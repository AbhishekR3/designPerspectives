/**
 * BMO as the server routes and the CLI run it (COD-02): from a few selectors (a task, a level, a diagram, an
 * object, a lens, a pasted description, a chat question with the IDs it refers to and the earlier turns) the server itself assembles the task's inputs from the model, the code and the
 * drafts, builds the prompt, shows it (`previewOf`), and, when the person confirms its hash, sends it through the
 * backend the server chose and takes the answer (`runBmo`). Nothing a client sends is ever prompt text, an endpoint,
 * a provider, a model or a file to read; the selectors are checked strictly and unknown fields are refused.
 *
 * Where the answers go:
 * - "text": returned to the caller only, with every statement's citation status (`citations.ts`). Not stored in a file and not
 *   in the run log (the log has the template, the pack's hash and blocks, and the citation counts).
 *   The chat (`ask`) is the same here: earlier turns come as selectors (from the page, or from the person's own stored
 *   conversation, `conversations.ts`), are checked and capped, and are placed in a data block marked as earlier
 *   conversation, never in the system text.
 * - "import-file": `importToDraft` makes a draft (credited to the caller); the file's `source` is set by the server. With
 *   `RunDeps.onImportFile` (Wave 15b, the cards of the guided import) no draft is made: the caller takes the checked file.
 * - "decision": `createDecision` in the selected draft, status proposed, one undo step.
 * An answer that cannot be used is `BmoInvalid` (errors and the text to paste back); nothing is repaired.
 *
 * Every run that reached the backend is logged (`logRun`): who, task, template, hash, destination, sampling, usage, outcome,
 * the files sent and the pack; never the key, and the prompt only with `keepPrompts`.
 *
 * The model's context window (Wave 14a, `contextWindow.ts`): `planOptionsOf` turns the settings, and what the local runtime
 * reported, into plan options, so the routes, the CLI and the preview plan a run alike. With a known window the plan carries
 * its limits: they replace the budget as the size over which a run is refused, the budget stays the most dp fills by
 * itself, an import's digest is cut to what fits, and the confirm hash covers them. Without one nothing changes.
 *
 * A question that needs more than one prompt (Wave 33, `turns.ts`): the plan of an `ask` says what it can be split by
 * (`Planned.units`) and what one turn loses for size (`splitHintOf`). A part (`part`) and the turn that combines the parts'
 * answers (`combine`) are planned here too, from selectors only the server makes; a request body with either is refused.
 * An import of a level and a list of labels are split in the same way (`Planned.importUnits`, `importParts.ts`). A part of one makes
 * no draft: its checked file is given to the caller (`RunDeps.onImportPart`), which keeps it until the draft is made of all parts.
 *
 * The reviews (Wave 11, COD-18: `antipattern-review`, `check-decisions`, `propose-ratings`) are about one part of the design
 * (`planReview`). Their plan holds what was asked and what dp's own checks say about it, from one run of the checks, so the rows made
 * from the answer (`reviewRows.ts`) and the prompt are about the same version of the model.
 *
 * A round of a talk (Wave 20, `talk`) is about one part of the main model (`planTalkRound`). What was said so far comes in the stored
 * selector (`TalkSelector`), fixed when the round was opened, and is told apart as the person's words and BMO's (`talkBlocks.ts`).
 *
 * What a text prompt holds is decided here, as items for the context pack (`contextPack.ts`): the subject, the decisions
 * about it, scan facts, code excerpts and Markdown doc sections through the file gate, and what was left out and why.
 */

import { createHash } from "node:crypto";
import path from "node:path";
import { cleanRel, filesOf, realCodeRoot, whyNoCode, type CodeGate, type CodeSource } from "../core/codeFiles.js";
import { closedIn, withoutOwnFolders } from "../core/codeView.js";
import { ImportReader } from "../core/importReader.js";
import { diagramOf, diffModels } from "../core/diff.js";
import * as decisions from "../core/decisions.js";
import type { Drafts } from "../core/drafts.js";
import { logError } from "../core/logContext.js";
import { keyCodeHints } from "../core/keyCode.js";
import { decisionPart, decisionRow, listRows, noteRow, reviewable, reviewChecker, reviewRules, reviewRuleState, rulesOfRow, type CheckScope } from "../core/designReview.js";
import { measureModel } from "../core/metrics.js";
import { buildIndex, elementSummary, ModelError, pathsCover, relationshipSummary, type Index } from "../core/modelEdits.js";
import { modelRun } from "../core/modelRun.js";
import { extOf, PICK_TEXT } from "../core/openTypes.js";
import { isHidden, LOCAL_PATH_MAX, realLoose, trimSlashes, withRealpathMemo } from "../core/util.js";
import { NotFound, ownFolders, type EditFn, type ModelSource, type Project } from "../core/project.js";
import { editSeen } from "../core/visibleEdit.js";
import { isVisibleModel, type Sight } from "../core/visibleModel.js";
import { K1 } from "../core/wordIndex.js";
import { checkProject, diffMarkdown, type CheckResult } from "../core/cliReports.js";
import { ARCHITECT, lensesOf, REMOVED_LENS_IDS, SECTIONS } from "../core/designPerspectivesFile.js";
import { ImportRejected, importToDraft } from "../import/importer.js";
import { AttachmentStore, attachmentsPath } from "../core/attachments.js";
import { CommentStore, commentsPath, seenThreadsIn, targetNamesIn, targetsIn } from "../core/comments.js";
import { ReferenceStore, referencePath } from "../core/reference.js";
import { rolesFor } from "../core/roles.js";
import { readRules } from "../core/rules/settings.js";
import type { Relationship } from "../core/workspace.js";
import { readIntake } from "../import/intake.js";
import { interviewForPrompt, type InterviewForPrompt } from "../import/interviewPrompt.js";
import { readInterview } from "../import/interviewState.js";
import { isFactOpen, openOnly, openPaths } from "../import/openOnly.js";
import { readEvidence, type Fact } from "../import/scan.js";
import { HIDDEN_NOT_CHECKED, NEEDS_WHOLE } from "../shared/hidingWords.js";
import { contractListText } from "../shared/contractText.js";
import { NO_DIGEST_TO_READ, NO_SUMMARY_AS_IS, SUMMARY_OF_MAIN, WHICH_PART } from "../shared/digestWords.js";
import { CHOSEN_RULES, isGap, RULE_IDS, type RuleId } from "../shared/rules.js";
import { TALK_ONLY_MAIN } from "../shared/talkWords.js";
import { saysNothing } from "../shared/text.js";
import {
  AMBIGUOUS_MAX,
  BMO_ASK_LIMITS,
  BMO_CALL_PIECES_MAX,
  BMO_CONVERSATION_LIMITS,
  BMO_REVIEW_LIMITS,
  BMO_TALK_LIMITS,
  type AmbiguousImport,
  type BmoAskInfo,
  type BmoCallPart,
  type BmoCallPreview,
  type BmoCitedAnswer,
  type BmoCardsMade,
  type BmoLocalFileRead,
  type BmoPickableLocalFile,
  type BmoPickableThread,
  type BmoDestination,
  type BmoMaskedItem,
  type BmoPreview,
  type BmoRunFailure,
  type BmoRunLimits,
  type BmoRunResult,
  type BmoSendAsIs,
  type BmoSplitHint,
  type BmoSummaryMade,
  type BmoTalkKind,
  type CommentThread,
  type Decision,
  type Diagram,
  type FieldError,
  type Finding,
  type ImportDraftResult,
  type ImportFile,
  type Lens,
  type ReferenceEntry,
} from "../shared/types.js";
import { asBmoError, BmoError, estimateTokens, type Backend } from "./backend.js";
import { answerNames, squashSpace, type CombineInput } from "./citations.js";
import { limitsFor } from "./contextWindow.js";
import { digestItems, stillOpen, type DigestLook, type Digests, type KeptDigests } from "./digestPack.js";
import { loadCorpus, searchHelp, type HelpSection } from "./help.js";
import { importHintOf, importLossOf, importPart, importUnits, proposalOf, type EarlierPart, type ImportPartPlan, type ImportUnits } from "./importParts.js";
import { digestCapOf, fitInputs, interviewFor, levelSetup, parseHandoffRequest, type InputPart, type Told } from "./importTasks.js";
import { logRun, samplingFor } from "./providerBackend.js";
import { PIECE_B } from "./retrieval/search.js";
import { factLine, linesOf, notIn, OBJECT_FILE_BYTES, OBJECT_FILES, objectExcerpts, pieceWithout, type FoundPiece, type ObjectExcerpt, type ObjectExcerptOptions, type Sent } from "./codeExcerpts.js";
import { importExcerptOptions, importFiles } from "./importChoices.js";
import {
  ATTACHMENT_KEY,
  decisionItem,
  DIGEST_REF,
  docItems,
  factItem,
  fieldLeftOuts,
  fileItem,
  LOCAL_FILE_KEY,
  modelItem,
  seenByOf,
  type ContextPack,
  type DocItems,
  type LeftOut,
  type PackItem,
  type VisibilityRule,
} from "./contextPack.js";
import { authorLookupFromFiles, commentItems, MAX_PICKED_THREADS, rolesItem, type AuthorLookup } from "./packComments.js";
import { attachedFiles, localFileName, PICK_DIRECT_ONLY, PICK_NOT_ATTACHED, PICK_NOT_HERE, type AttachmentReader, type PickedFile } from "./packAttachments.js";
import { checkPaste, pasteExpectedOf, replyProblemText, type PasteCheck } from "./pasteCheck.js";
import { diagramStickyItems, noteItems, objectStickyItems, objectWords } from "./packNotes.js";
import {
  accessPhrase,
  asLines,
  changesText,
  conditionPhrase,
  diagramText,
  modelText,
  objectText,
  overviewText,
  ownerWords,
  parentChain,
  relationshipLine,
  stepsPhrase,
  unlabelledRelationships,
  withoutMarks,
} from "./modelText.js";
import { fileGate, searchGate, withoutGlob } from "./fileGate.js";
import { keyCodeBlockText } from "./keyCodeProposals.js";
import {
  CALL_GONE,
  CALL_ID,
  CALL_LINE_GONE,
  CALL_MAIN_ONLY,
  CALL_NOT_HERE,
  callText,
  cutCall,
  cutName,
  observedCall,
  readCallPart,
  shownOf,
  STALE_CALL,
  STALE_PIECES,
  tooLongToBuild,
  type CallPiece,
  type CallSeen,
  type CallShown,
  type ObservedCall,
} from "./observedCall.js";
import { BMO_HANDOFF_FOLDER, noteKey, templateFor, TEMPLATES, withDigests, type BlockName, type Template, type Variant } from "./prompts.js";
import { buildWithRedaction, canonicalSendAsIs, RedactionScope, withRedaction, type MaskReport, type SentValues } from "./redact.js";
import { readNotSecret } from "./notSecret.js";
import {
  changesScope,
  characteristicsItem,
  couplingItems,
  decisionEntry,
  decisionsFor,
  diagramScope,
  elementScope,
  findingItems,
  listEntry,
  NAMELESS,
  noteEntry,
  refsScope,
  scopeBehind,
  toldChanges,
  type ReviewScope,
} from "./reviewBlocks.js";
import type { AskedEntry } from "./reviewRows.js";
import { codeSeenIn, draftWords, needWhole, shownKey, viewIn, visibilityOf } from "./sight.js";
import { STORED_KEYS, STORED_PART, STORED_SAID, STORED_TALK, TALK_SAID_MAX, TALK_TEXT_MAX } from "./storedSelectors.js";
import { closesNow } from "../import/digests.js";
import { closedNow } from "./openNow.js";
import { personContext } from "./personContext.js";
import { roundItem, saidBlocks } from "./talkBlocks.js";
import { capOf, talkFacts } from "./talkPlan.js";
import { estimateCost, effectiveCommand, effectiveModel, runTokenLimit, windowOptionsOf, destination as settingsBase, type BmoSettings, type WindowOptions } from "./settings.js";
import {
  getTask,
  pasteBackText,
  preview,
  runTask,
  STALE_PREVIEW,
  TASK_IDS,
  TASKS,
  fillFor,
  packBudget,
  narrowImport,
  sizeRefusal,
  type AskInput,
  type AskTurn,
  type ChallengeInput,
  type Covered,
  type DigestSummaryInput,
  type DraftChangesInput,
  type ExplainInput,
  type PackExtras,
  type TalkInput,
  type ProposeKeyCodeInput,
  type HelpInput,
  type ImportLevelInput,
  type RatingsInput,
  type ReviewInput,
  type ReviewMaterial,
  type Task,
  type ResolveImportsInput,
  type TaskContext,
  type TaskId,
} from "./tasks.js";

export type { CombineInput };

// ------------------------------------------------------------------ selectors

/** One part of a split question or import (Wave 33): which of its units this prompt is for. Made by the server only (`turns.ts`). */
export interface PartSelector {
  /**
   * refs: some of the question's objects. children: some children of its one object. boxes: some boxes of its diagram.
   * candidates: some candidates of the level (import-level). relationships: some of those to label (suggest-labels).
   */
  by: "refs" | "children" | "boxes" | "candidates" | "relationships";
  /** What this part covers, in order (IDs). */
  ids: string[];
  /** children: this part also carries the object's own text, notes and the code no child maps. candidates: also what belongs to no candidate. */
  rest?: true;
  /** What the other parts cover (IDs), so the prompt can say so. */
  others: string[];
  /** From 1. */
  index: number;
  of: number;
}

/** What the person said to one question of BMO's in an earlier round of a talk (Wave 20). Only `typed` is their own words: the rest is BMO's, or a word of dp's. */
export interface TalkSaid {
  /** The name of the part the round was about. */
  round: string;
  question: string;
  /** One of BMO's options, which they chose. */
  picked?: string;
  typed?: string;
  /** They said "I don't know". */
  unknown?: true;
}

/** What one run of a round is told besides the material (Wave 20): fixed when the round is opened, so that an answer given meanwhile changes no prompt. */
export interface TalkSelector {
  /** How many questions BMO may ask. */
  cap: number;
  /** "More questions": another run about the same part. */
  more?: true;
  /** Oldest first, as `kept` and `asked`. */
  told: TalkSaid[];
  /** Statements of BMO's that the person kept. */
  kept: { round: string; text: string }[];
  /** The questions BMO asked before, word for word: not to be asked again. */
  asked: string[];
  /**
   * The files that BMO gave as the reason of one of its texts above. No prompt holds them: a text that was made from a file that is
   * closed now is not sent, also where it does not name the file (`saidBlocks`).
   */
  cited?: TalkCited[];
}
export interface TalkCited {
  /** The question or the statement, word for word. */
  text: string;
  files: string[];
  /**
   * It cites a line of a digest, which does not say from which files it was made: what the project closed when BMO got that digest
   * (`closesNow`). Since something was closed or opened after that, dp cannot tell whether the text is about code that is closed now.
   */
  closes?: string;
}

/** What a client may say about a task. Everything else (the prompt, the endpoint, the model, the files) is the server's. */
export interface Selectors {
  task: TaskId;
  /** import-level: c1, c2 or c3. */
  level?: "c1" | "c2" | "c3";
  /** import-level at c3: the container's ID. */
  container?: string;
  /** describe-to-model: the person's description. */
  text?: string;
  /** explain, challenge: a diagram key. */
  diagram?: string;
  /** explain, propose-key-code, resolve-imports: an element ID. */
  element?: string;
  /** explain: a relationship ID. */
  relationship?: string;
  /**
   * explain (Wave 29, "Send this call to BMO"): an observed call, by its ID in the run log of System Testing. What is explained is then its
   * relationship with what this call showed, so nothing else says what to explain. Never in a stored conversation.
   */
  call?: string;
  /** With `call`: what of it is asked about (left out: all of it). */
  callPart?: BmoCallPart;
  /** explain, ask: a lens, by ID or name (ask: the Architect lens when not given). */
  lens?: string;
  /** ask: the IDs of the elements and relationships the person referred to (at most BMO_ASK_LIMITS.refs). antipattern-review, check-decisions: the selected ones to look at (at most BMO_REVIEW_LIMITS.refs). */
  refs?: string[];
  /** antipattern-review, check-decisions (Wave 11): look at what the draft shown changes. */
  changes?: true;
  /** antipattern-review: the problems to look for, 1 to BMO_REVIEW_LIMITS.asked: `list:<key>` of dp's own list or `note:<slug>` of a reference note. */
  entries?: string[];
  /** check-decisions: the numbers of accepted decisions, at most as many; left out: those about the part looked at, and those that name nothing. */
  decisions?: string[];
  /** ask: earlier turns of the chat, oldest first (at most BMO_ASK_LIMITS.turns). */
  history?: AskTurn[];
  /** ask: the stored conversation the question belongs to (Wave 33; the route looks it up). Recorded in the run log; never in the prompt. */
  conversation?: string;
  /** explain, ask, challenge: Markdown files under the code root a person picked (at most MAX_DOCS); read through the file gate. */
  docs?: string[];
  /**
   * explain, ask, challenge: comment threads a person picked in the preview (at most MAX_PICKED_THREADS IDs), besides the
   * threads BMO reads anyway (their author holds `edit`, REC-03). Each must be a thread about the scope; they become block
   * text, so the preview's hash covers them.
   */
  threads?: string[];
  /**
   * Wave 16b (item 10), explain, ask, challenge: a file on the person's computer to read for this one run, by its path exactly
   * as a local attachment of the scope stores it (one of the preview's `pickableLocalFiles`). Allowed only where the server
   * lets BMO read a file on this computer (BmoEnv `readLocal`); its text goes in the attached-files block, so the hash covers it.
   * import-level and its parts (Wave 15b): one of the files on a computer that the guided import names, on a direct run only; its
   * text goes in the person-context block.
   */
  localFile?: string;
  /**
   * Wave 25a (COD-03): send masked values as they are in this run: "all", or items of the preview's `masked` list (file, line
   * and key name; never a value). Each must be one of this prompt's masked items, else the preview is refused; the hash covers
   * the choice. Never applies to a value in a hidden path (`.env.example`), under `.dp/` or in a deny-listed name.
   */
  sendAsIs?: BmoSendAsIs;
  /**
   * Wave 33, ask: which left-out items must be in this prompt, by the keys the preview gave them (`BmoLeftOut.include`). A key
   * only names something the question reads anyway: one that names anything else is refused, and the file gate still applies.
   */
  include?: string[];
  /** Wave 33, server only: this prompt is one part of the question. Never taken from a request. */
  part?: PartSelector;
  /** Wave 33, server only: this prompt puts the parts' answers together. Never taken from a request, never stored. */
  combine?: CombineInput;
  /** Wave 33, server only, a part of an import: the answers of the parts before it. Never taken from a request, never stored with it. */
  earlier?: EarlierPart[];
  /** Wave 20, server only, talk: what was said so far, as it was when the round was opened. Never taken from a request. */
  talk?: TalkSelector;
}

/** What a request may send. `part`, `combine`, `earlier` and `talk` are not here: only the server makes them. */
const SELECTOR_KEYS = [
  "task",
  "level",
  "container",
  "text",
  "diagram",
  "element",
  "relationship",
  "call",
  "callPart",
  "lens",
  "refs",
  "history",
  "conversation",
  "docs",
  "threads",
  "localFile",
  "sendAsIs",
  "include",
  "changes",
  "entries",
  "decisions",
] as const;
/** What a request about an observed call may hold besides it. */
const WITH_CALL: ReadonlySet<string> = new Set(["task", "call", "callPart", "sendAsIs"] satisfies (typeof SELECTOR_KEYS)[number][]);
/** The most items one run may send as they are (more: send "all"). */
export const MAX_SEND_AS_IS = 200;
const THREAD_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** The most docs a person may pick for one run. */
export const MAX_DOCS = 5;
const CONVERSATION_ID = /^[a-z0-9-]{1,40}$/;
const MAX_SELECTOR = 500;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Check a request body strictly; `extra`: other fields the caller reads itself (`hash`). A ModelError says what is wrong. */
export function parseSelectors(b: unknown, extra: readonly string[] = []): Selectors {
  if (!isObject(b)) throw new ModelError("The request body must be a JSON object.");
  const allowed = new Set<string>([...SELECTOR_KEYS, ...extra]);
  for (const k of Object.keys(b)) {
    if (!allowed.has(k))
      throw new ModelError(`Unknown field "${k}". BMO builds the prompt itself and the server chooses the backend, the model and the endpoint; send only: ${[...allowed].join(", ")}.`);
  }
  const task = b.task;
  if (typeof task !== "string" || !(TASK_IDS as readonly string[]).includes(task)) throw new ModelError(`"task" must be one of ${TASK_IDS.join(", ")}.`);
  const out: Selectors = { task: task as TaskId };
  for (const k of ["container", "diagram", "element", "relationship", "lens"] as const) {
    const v = b[k];
    if (v === undefined) continue;
    if (typeof v !== "string" || !v.trim() || v.length > MAX_SELECTOR) throw new ModelError(`"${k}" must be text (up to ${MAX_SELECTOR} characters).`);
    out[k] = v.trim();
  }
  if (b.call !== undefined) {
    if (task !== "explain") throw new ModelError('"call" is only for the task "explain".');
    if (typeof b.call !== "string" || !CALL_ID.test(b.call)) throw new ModelError('"call" must be the ID of a call in the run log, such as "c12".');
    const other = SELECTOR_KEYS.find((k) => b[k] !== undefined && !WITH_CALL.has(k));
    if (other) throw new ModelError(`"${other}" is not used with "call": BMO explains one observed call, with its relationship and the two ends of it.`);
    out.call = b.call;
  }
  if (b.callPart !== undefined) {
    if (out.call === undefined) throw new ModelError('"callPart" is only used with "call".');
    const part = readCallPart(b.callPart);
    if (!part)
      throw new ModelError(`"callPart" must be "no-bodies" or one numbered piece, such as {"n": 1, "of": 3} (at most ${BMO_CALL_PIECES_MAX} pieces), with the "cut" of the preview or without one.`);
    out.callPart = part;
  }
  if (b.level !== undefined) {
    if (b.level !== "c1" && b.level !== "c2" && b.level !== "c3") throw new ModelError('"level" must be c1, c2 or c3.');
    out.level = b.level;
  }
  if (b.text !== undefined) {
    if (typeof b.text !== "string") throw new ModelError('"text" must be text.');
    out.text = b.text;
  }
  const reviews = task === "antipattern-review" || task === "check-decisions";
  if (b.refs !== undefined) {
    if (task !== "ask" && !reviews) throw new ModelError('"refs" is only for the task "ask" and for the reviews "antipattern-review" and "check-decisions".');
    out.refs = reviews ? parseRefs(b.refs, BMO_REVIEW_LIMITS.refs, "one review") : parseRefs(b.refs, BMO_ASK_LIMITS.refs, "one question");
  }
  if (b.history !== undefined) {
    if (task !== "ask") throw new ModelError('"history" is only for the task "ask".');
    out.history = parseHistory(b.history);
  }
  if (b.changes !== undefined) {
    if (!reviews) throw new ModelError('"changes" is only for the tasks "antipattern-review" and "check-decisions".');
    if (b.changes !== true) throw new ModelError('"changes" must be true: what the draft shown changes.');
    out.changes = true;
  }
  if (b.entries !== undefined) {
    if (task !== "antipattern-review") throw new ModelError('"entries" is only for the task "antipattern-review".');
    out.entries = parseAsked(b.entries, "entries", ENTRY, 'a problem of dp\'s list ("list:<key>") or a reference note ("note:<slug>")');
  }
  if (b.decisions !== undefined) {
    if (task !== "check-decisions") throw new ModelError('"decisions" is only for the task "check-decisions".');
    out.decisions = parseAsked(b.decisions, "decisions", DECISION_NUMBER, 'the number of a decision, such as "0003"', (d) => d.padStart(4, "0"));
  }
  if (b.conversation !== undefined) {
    if (task !== "ask") throw new ModelError('"conversation" is only for the task "ask".');
    if (typeof b.conversation !== "string" || !CONVERSATION_ID.test(b.conversation)) throw new ModelError('"conversation" must be 1 to 40 lower-case letters, digits or dashes.');
    out.conversation = b.conversation;
  }
  if (b.docs !== undefined) {
    if (task !== "explain" && task !== "ask" && task !== "challenge") throw new ModelError('"docs" is only for the tasks "explain", "ask" and "challenge".');
    if (!Array.isArray(b.docs) || b.docs.length > MAX_DOCS) throw new ModelError(`"docs" must be a list of at most ${MAX_DOCS} paths of Markdown files under the code folder.`);
    const docs: string[] = [];
    for (const d of b.docs) {
      if (typeof d !== "string" || !d.trim() || d.length > MAX_SELECTOR) throw new ModelError(`Every entry of "docs" must be a path (text up to ${MAX_SELECTOR} characters).`);
      if (!/\.md$/i.test(d.trim())) throw new ModelError(`"docs" takes Markdown files (.md) only; "${d.trim().slice(0, 80)}" is not one.`);
      if (!docs.includes(d.trim())) docs.push(d.trim());
    }
    out.docs = docs;
  }
  if (b.threads !== undefined) {
    if (task !== "explain" && task !== "ask" && task !== "challenge") throw new ModelError('"threads" is only for the tasks "explain", "ask" and "challenge".');
    if (!Array.isArray(b.threads) || b.threads.length > MAX_PICKED_THREADS) throw new ModelError(`"threads" must be a list of at most ${MAX_PICKED_THREADS} comment thread IDs.`);
    const threads: string[] = [];
    for (const t of b.threads) {
      if (typeof t !== "string" || !THREAD_ID.test(t)) throw new ModelError('Every entry of "threads" must be a comment thread ID (letters, digits, dashes and underscores, up to 80).');
      if (!threads.includes(t)) threads.push(t);
    }
    out.threads = threads;
  }
  if (b.localFile !== undefined) {
    if (task !== "explain" && task !== "ask" && task !== "challenge" && task !== "import-level")
      throw new ModelError('"localFile" is only for the tasks "explain", "ask", "challenge" and "import-level".');
    if (typeof b.localFile !== "string" || !b.localFile || b.localFile.length > LOCAL_PATH_MAX)
      throw new ModelError(`"localFile" must be the path of a file on your computer as it is attached (text up to ${LOCAL_PATH_MAX} characters).`);
    out.localFile = b.localFile;
  }
  if (b.sendAsIs !== undefined) out.sendAsIs = parseSendAsIs(b.sendAsIs);
  if (b.include !== undefined) {
    if (task !== "ask") throw new ModelError('"include" is only for the task "ask".');
    const max = BMO_CONVERSATION_LIMITS.include;
    if (!Array.isArray(b.include) || !b.include.length || b.include.length > max)
      throw new ModelError(`"include" must be a list of 1 to ${max} left-out items of the preview (their "include" values).`);
    for (const k of b.include) if (typeof k !== "string" || !k.trim() || k.length > MAX_SELECTOR) throw new ModelError(`Every entry of "include" must be text (up to ${MAX_SELECTOR} characters).`);
    out.include = [...new Set(b.include as string[])];
  }
  return out;
}

/** The most units one part (or the parts together) may name: a diagram's boxes. */
const MAX_PART_IDS = 5000;

/** What the parts of a task are made of; the other tasks have no parts. */
const PARTS_BY: Partial<Record<TaskId, readonly PartSelector["by"][]>> = { ask: ["refs", "children", "boxes"], "import-level": ["candidates"], "suggest-labels": ["relationships"] };

/** A stored part, checked on its own; the plan checks it against the question or the level as it is now (`partCovers`). */
function parsePart(v: unknown, task: TaskId): PartSelector {
  const bad = (what: string) => new ModelError(`The stored "part" is not valid: ${what}.`);
  if (!isObject(v)) throw bad("it must be an object");
  for (const k of Object.keys(v)) if (![...STORED_PART.must, ...STORED_PART.may].some((x) => x === k)) throw bad(`unknown field "${k}"`);
  const { by, rest, index, of } = v;
  const kinds = PARTS_BY[task] ?? [];
  if (!kinds.includes(by as PartSelector["by"])) throw bad(`"by" must be ${kinds.join(", ")}`);
  const ids = (k: "ids" | "others"): string[] => {
    const l = v[k];
    if (!Array.isArray(l) || l.length > MAX_PART_IDS || l.some((x) => typeof x !== "string" || !x.trim() || x.length > MAX_SELECTOR)) throw bad(`"${k}" must be a list of IDs`);
    if (new Set(l).size !== l.length) throw bad(`"${k}" names an ID twice`);
    return [...(l as string[])];
  };
  if (rest !== undefined && (rest !== true || (by !== "children" && by !== "candidates"))) throw bad('"rest" is only for children and candidates, and only true');
  const n = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= BMO_CONVERSATION_LIMITS.parts;
  if (!n(index) || !n(of) || index > of) throw bad(`"index" and "of" must be whole numbers from 1 to ${BMO_CONVERSATION_LIMITS.parts}, "index" at most "of"`);
  const out: PartSelector = { by: by as PartSelector["by"], ids: ids("ids"), ...(rest ? { rest: true as const } : {}), others: ids("others"), index, of };
  // A part of an import that has its answer keeps it when what it was about left the scan.
  if (!out.ids.length && !out.rest && task === "ask") throw bad("it covers nothing");
  return out;
}

/** What a stored round was told (Wave 20). */
function parseTalk(v: unknown): TalkSelector {
  const bad = (what: string) => new ModelError(`The stored "talk" is not valid: ${what}.`);
  const only = (o: Record<string, unknown>, keys: { must: readonly string[]; may: readonly string[] }, at: string): void => {
    for (const k of Object.keys(o)) if (![...keys.must, ...keys.may].includes(k)) throw bad(`${at} has an unknown field "${k.slice(0, 80)}"`);
  };
  const text = (x: unknown, max: number, at: string): string => {
    if (typeof x !== "string" || !x.trim() || x.length > max) throw bad(`${at} must be text (up to ${max} characters)`);
    return x;
  };
  const list = (x: unknown, at: string, max = TALK_SAID_MAX): unknown[] => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > max) throw bad(`"${at}" must be a list of at most ${max} items`);
    return x;
  };
  if (!isObject(v)) throw bad("it must be an object");
  only(v, STORED_TALK, "it");
  const { cap, more } = v;
  if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > BMO_TALK_LIMITS.questionsMost) throw bad(`"cap" must be a whole number from 1 to ${BMO_TALK_LIMITS.questionsMost}`);
  if (more !== undefined && more !== true) throw bad('"more" can only be true');
  const told = list(v.told, "told").map((x, i): TalkSaid => {
    const at = `"told" ${i + 1}`;
    if (!isObject(x)) throw bad(`${at} must be an object`);
    only(x, STORED_SAID, at);
    if (x.unknown !== undefined && (x.unknown !== true || x.picked !== undefined || x.typed !== undefined)) throw bad(`${at}: "unknown" can only be true, and stands alone`);
    if (x.unknown === undefined && x.picked === undefined && x.typed === undefined) throw bad(`${at} says nothing`);
    return {
      round: text(x.round, TALK_TEXT_MAX.round, `${at}: "round"`),
      question: text(x.question, TALK_TEXT_MAX.question, `${at}: "question"`),
      ...(x.picked === undefined ? {} : { picked: text(x.picked, TALK_TEXT_MAX.picked, `${at}: "picked"`) }),
      ...(x.typed === undefined ? {} : { typed: text(x.typed, BMO_TALK_LIMITS.answerChars, `${at}: "typed"`) }),
      ...(x.unknown ? { unknown: true as const } : {}),
    };
  });
  const kept = list(v.kept, "kept").map((x, i) => {
    const at = `"kept" ${i + 1}`;
    if (!isObject(x)) throw bad(`${at} must be an object`);
    only(x, { must: ["round", "text"], may: [] }, at);
    return { round: text(x.round, TALK_TEXT_MAX.round, `${at}: "round"`), text: text(x.text, TALK_TEXT_MAX.kept, `${at}: "text"`) };
  });
  const asked = list(v.asked, "asked").map((x, i) => text(x, TALK_TEXT_MAX.question, `"asked" ${i + 1}`));
  // One for a question, whether it was answered or not, and one for a kept statement.
  const cited = list(v.cited, "cited", 2 * TALK_SAID_MAX).map((x, i): TalkCited => {
    const at = `"cited" ${i + 1}`;
    if (!isObject(x)) throw bad(`${at} must be an object`);
    only(x, { must: ["text", "files"], may: ["closes"] }, at);
    return {
      text: text(x.text, TALK_TEXT_MAX.kept, `${at}: "text"`),
      files: list(x.files, `${at}: "files"`).map((f) => text(f, TALK_TEXT_MAX.file, `${at}: a file`)),
      ...(x.closes === undefined ? {} : { closes: text(x.closes, 128, `${at}: "closes"`) }),
    };
  });
  return { cap, ...(more ? { more: true as const } : {}), told, kept, asked, ...(cited.length ? { cited } : {}) };
}

/**
 * The selectors of a stored turn (Wave 33), checked as strictly as a request: only what a conversation keeps, plus the `part`
 * or the `talk` (Wave 20) the server made. A picked local file, a "send as it is" choice, earlier turns, a conversation ID and `combine` are refused:
 * they are given anew for every run.
 */
export function parseStoredSelectors(v: unknown): Selectors {
  if (!isObject(v)) throw new ModelError("Stored selectors must be a JSON object.");
  for (const k of Object.keys(v)) if (!(STORED_KEYS as readonly string[]).includes(k)) throw new ModelError(`Stored selectors have an unknown field "${k.slice(0, 80)}".`);
  const { part, talk, ...rest } = v;
  const out = parseSelectors(rest);
  if (talk !== undefined) {
    if (out.task !== "talk") throw new ModelError('"talk" is only for the task "talk".');
    if (out.element === undefined) throw new ModelError('A stored round needs its "element".');
    if (part !== undefined) throw new ModelError('"part" is not for the task "talk".');
    return { ...out, talk: parseTalk(talk) };
  }
  if (part === undefined) return out;
  if (!PARTS_BY[out.task]) throw new ModelError(`"part" is only for the tasks ${Object.keys(PARTS_BY).join(", ")}.`);
  return { ...out, part: parsePart(part, out.task) };
}

const SEND_AS_IS_SHAPE = '"sendAsIs" must be "all" or a list of masked items of the preview, {"file", "line", "key"?}';

function parseSendAsIs(v: unknown): BmoSendAsIs {
  if (v === "all") return "all";
  if (!Array.isArray(v) || !v.length || v.length > MAX_SEND_AS_IS) throw new ModelError(`${SEND_AS_IS_SHAPE} (1 to ${MAX_SEND_AS_IS} items).`);
  return canonicalSendAsIs(
    v.map((x, i) => {
      if (!isObject(x)) throw new ModelError(`${SEND_AS_IS_SHAPE}: item ${i + 1} is not one.`);
      for (const k of Object.keys(x))
        if (k !== "file" && k !== "line" && k !== "key") throw new ModelError(`"sendAsIs" item ${i + 1}: unknown field "${k}"; only "file", "line" and "key" (never a value).`);
      if (typeof x.file !== "string" || !x.file || x.file.length > MAX_SELECTOR) throw new ModelError(`"sendAsIs" item ${i + 1}: "file" must be text (up to ${MAX_SELECTOR} characters).`);
      if (typeof x.line !== "number" || !Number.isInteger(x.line) || x.line < 1) throw new ModelError(`"sendAsIs" item ${i + 1}: "line" must be a line number (1 or more).`);
      if (x.key !== undefined && (typeof x.key !== "string" || !x.key || x.key.length > MAX_SELECTOR))
        throw new ModelError(`"sendAsIs" item ${i + 1}: "key" must be text (up to ${MAX_SELECTOR} characters).`);
      return { file: x.file, line: x.line, ...(typeof x.key === "string" ? { key: x.key } : {}) };
    }),
  );
}

const ENTRY = /^(?:list|note):[a-z0-9][a-z0-9-]{0,79}$/;
const DECISION_NUMBER = /^\d{1,6}$/;

/** What one review asks about (Wave 11): 1 to BMO_REVIEW_LIMITS.asked different ones, each of them written as `what` says. */
function parseAsked(v: unknown, field: "entries" | "decisions", each: RegExp, what: string, as: (x: string) => string = (x) => x): string[] {
  const max = BMO_REVIEW_LIMITS.asked;
  if (!Array.isArray(v) || !v.length) throw new ModelError(`"${field}" must be a list of 1 to ${max}: ${what}. Choose at least one.`);
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !each.test(x)) throw new ModelError(`Every entry of "${field}" must be ${what}.`);
    if (!out.includes(as(x))) out.push(as(x));
  }
  if (out.length > max) throw new ModelError(`"${field}" holds ${out.length}; one request asks about at most ${max}. Choose fewer, and ask about the others after that.`);
  return out;
}

function parseRefs(v: unknown, max: number, where: string): string[] {
  if (!Array.isArray(v)) throw new ModelError('"refs" must be a list of element or relationship IDs.');
  if (v.length > max) throw new ModelError(`"refs" holds ${v.length} IDs; at most ${max} objects can be referenced in ${where}.`);
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !x.trim() || x.length > MAX_SELECTOR) throw new ModelError(`Every entry of "refs" must be an ID (text up to ${MAX_SELECTOR} characters).`);
    if (!out.includes(x.trim())) out.push(x.trim());
  }
  return out;
}

function parseHistory(v: unknown): AskTurn[] {
  const L = BMO_ASK_LIMITS;
  if (!Array.isArray(v)) throw new ModelError('"history" must be a list of earlier turns, {"role": "you" or "bmo", "text": ...}.');
  if (v.length > L.turns) throw new ModelError(`"history" holds ${v.length} turns; at most ${L.turns} earlier turns are sent.`);
  let total = 0;
  return v.map((t, i) => {
    if (!isObject(t)) throw new ModelError(`"history" entry ${i + 1} must be {"role": "you" or "bmo", "text": ...}.`);
    for (const k of Object.keys(t)) if (k !== "role" && k !== "text") throw new ModelError(`"history" entry ${i + 1}: unknown field "${k}"; only "role" and "text".`);
    if (t.role !== "you" && t.role !== "bmo") throw new ModelError(`"history" entry ${i + 1}: "role" must be "you" or "bmo".`);
    if (typeof t.text !== "string" || !t.text.trim()) throw new ModelError(`"history" entry ${i + 1}: "text" must be text.`);
    if (t.text.length > L.turnChars) throw new ModelError(`"history" entry ${i + 1} has ${t.text.length} characters; at most ${L.turnChars}.`);
    total += t.text.length;
    if (total > L.historyChars) throw new ModelError(`The earlier turns have more than ${L.historyChars} characters together; send fewer.`);
    return { role: t.role, text: t.text };
  });
}

// ------------------------------------------------------------------ planning a task

/** What a task does to the project when it succeeds. */
export type Effect = "none" | "new-draft" | "edit-draft";

/** The tasks that make a draft (the caller needs the right to create one) or write into one (the right to edit it). */
export const EFFECT: Record<TaskId, Effect> = {
  "import-level": "new-draft",
  "describe-to-model": "new-draft",
  "suggest-labels": "new-draft",
  explain: "none",
  challenge: "none",
  "draft-summary": "none",
  "decision-from-draft": "edit-draft",
  ask: "none",
  help: "none",
  // Proposals only: nothing is saved by the task. A person pins a row with the normal edit (`edit`, or `draft.edit` in a draft).
  "propose-key-code": "none",
  // Shown only: nothing is saved and no line is drawn from the answer.
  "resolve-imports": "none",
  // Shown only. What a person makes of a row (a review, a task, stars) is an edit of its own, with its own permission.
  "antipattern-review": "none",
  "check-decisions": "none",
  "propose-ratings": "none",
  // Kept beside the digest as a proposal (`RunDeps.onSummary`), for a person who may keep one: the model stays as it is.
  "digest-summary": "none",
  // Kept in the person's own talk (`conversations.ts`), or shown only. Nothing of it is in the model or in the project's files.
  talk: "none",
};

/** The model version a task reads (explain, challenge, the draft tasks): `ref` is `main` or `draft:<id>`. */
export interface BmoView {
  src: ModelSource;
  ref: string;
  code: CodeSource;
}

export interface BmoEnv {
  project: Project;
  drafts: Drafts;
  disk: CodeSource;
  view: BmoView;
  /**
   * What the person's role sees of the project's versions (Wave 19, SEC-04); null or left out: everything. `view` is then the version, and
   * its code, as they see them: a caller with whole versions gets both from `envSeenBy` (sight.ts). `project`, `drafts` and `disk` stay the
   * whole ones, so nothing here may read them for a text without the sight.
   */
  sight?: Sight | null;
  /** Whose drafts keep their title although they touch a part the role cannot see. Default: the person of the request; null: nobody's (what somebody else with the role gets). */
  person?: string | null;
  /** The project's comment threads (default: read from `architecture/comments/`). One store for every version shown. */
  comments?: readonly CommentThread[];
  /**
   * Who holds what, for the comments BMO reads (REC-03): the server passes its sign-in (`authorLookupOf`); default: the
   * project's own users file and accepted roles (`authorLookupFromFiles`), which is right for a single project and the CLI.
   */
  authors?: AuthorLookup;
  /** The project's attachment store, for the attached-files block (Wave 16a; default: `architecture/attachments/`, read only). One store for every version shown. */
  attachments?: AttachmentReader;
  /**
   * Wave 16b: reads a file on this computer that the person picked (`localFile`), as packAttachments.ts `readPickedFile`
   * does. The server passes it only when dp runs on this computer and the request came from it (routes/bmo.ts); absent, a
   * pick is refused.
   */
  readLocal?: (stored: string) => { text: string; bytes: number };
  /**
   * Wave 29: a call of the run log as the browser shows it, by its ID, or null when it is gone. The server passes it only to a person who may
   * see the calls (routes/bmo.ts); absent (the CLI, another role), a prompt about a call is refused.
   */
  calls?: (id: string) => CallSeen | null;
  /** The reference notes a person reads here (Wave 11): the project's, and those of its hub that it has not replaced. Default: the project's own, from `architecture/reference/`. */
  notes?: () => readonly ReferenceEntry[];
  /** Why no box is expected to have a line here (a hub's shared catalog), for dp's own checks (`FindingsInput.noLinesExpected`). */
  noLinesExpected?: string;
}

export interface Planned {
  task: Task<unknown>;
  /** The template the prompt is built from (`templateRef` gives `id@version`). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  template: Template<any>;
  inputs: unknown;
  context: TaskContext;
  effect: Effect;
  /** The draft a draft task works on. */
  draftId?: string;
  /** ask: what the question carries besides itself (shown in the preview). */
  ask?: BmoAskInfo;
  /** The context pack these inputs build (undefined when the prompt cannot be built: the preview then says why). */
  pack?: ContextPack;
  /** The prompt's estimate, with `pack`. */
  estTokens?: number;
  /** ask (Wave 33): what the question can be split by, when it has two units or more. */
  units?: AskUnits;
  /** import-level (C2, C3) and suggest-labels (Wave 33): what it can be split by. */
  importUnits?: ImportUnits;
  /** import-level, suggest-labels: this is one part, and its answer makes no draft. */
  importPart?: ImportPartPlan;
  /** import-level: the settings' budget for the digest (the intake has its own), less what people wrote and the files they named take (`digestCapOf`). */
  digestCap?: number;
  /** import-level: what the prompt is told of the guided import, masked (Wave 15b). `problem`: the answers cannot be read, so the prompt has none. */
  interview?: InterviewForPrompt;
  /** import-level, suggest-labels (Wave 15b): the answer goes onto the cards, for everyone in the project. Set by the route; not in the hash. */
  cards?: true;
  /** The diagram and lens the prompt was built from. */
  scope: BmoPreview["scope"];
  /** ask: the conversation's ID, for the run log only. */
  conversation?: string;
  /** explain, ask, challenge: the threads about the scope the pack did not take, which a person may pick (REC-03). */
  pickableThreads?: BmoPickableThread[];
  /** explain, ask, challenge (Wave 16b): the scope's text files on the person's computer a person may pick, where reading one is allowed. */
  pickableLocalFiles?: BmoPickableLocalFile[];
  /** The file on the person's computer this plan's pack read (the `localFile` selector); the preview says whether its text
   *  made it into the prompt (`localFileShown`). */
  localFile?: PickedFile;
  /** The reviews (Wave 11): which part of the design it is about, and how many things it asks about. */
  review?: NonNullable<BmoPreview["review"]>;
  /** The role whose "Cannot see" list left parts out (Wave 19), by its name; not there for a person who sees everything. */
  builtFor?: string;
  /** Where a search by words may look for more code for this prompt (Wave 14b, `planWithSearch`); not there: such a prompt gets none. */
  look?: CodeLook;
  /** What the search found, when the prompt holds some of it: the prompt is built again with the same pieces. */
  found?: Found;
  /** What the preview says of the search. */
  search?: NonNullable<BmoPreview["search"]>;
  /** Which digests of the code the prompt was built with (Wave 22): what a written prompt keeps of them. */
  digests?: KeptDigests;
  /** explain (Wave 29): the observed call the prompt is about. */
  call?: CallPlan;
}

/** What a prompt holds of an observed call, and how else it can be asked about. */
export interface CallPlan extends Pick<BmoCallPreview, "pieces" | "cut" | "withoutBodies"> {
  shown: CallShown;
  /** `TaskContext.notBuiltTokens`: the bodies are far too long, so they are not in `shown`, and the prompt is refused. */
  notBuiltTokens?: number;
}

/** What a search for more code looks for, and where. */
export interface CodeLook {
  /** The code paths of what the request is about, or null: the whole code folder, for a question that names no object. */
  in: readonly string[] | null;
  /** Paths that belong to another part of the question. */
  skip?: (rel: string) => boolean;
  /** The texts whose words are looked for; the pieces that fit each of them take turns. */
  texts: readonly string[];
  /** Without Markdown: a review reads none. */
  noDocs?: true;
}

/** What a search found for a prompt, best first. */
export interface Found {
  pieces: readonly FoundPiece[];
  /** The keys of the doc sections that had no room beside them: where a piece shows lines of one, the piece goes in and the section does not. */
  noRoom?: ReadonlySet<string>;
}
/** The part of the code block's room that found pieces take beside the files of what the request is about. */
export const FOUND_SHARE = 0.4;

/** What a question can be split by (Wave 33): its objects, the children of its one object, or the boxes of its diagram. */
export interface AskUnits {
  by: PartSelector["by"];
  /** In the order the parts take them. `alone`: the one object itself, apart from its children (`PartSelector.rest`). */
  units: Covered[];
  /** The units an object's material belongs to: itself, or for a line of a diagram the boxes at its ends. */
  owners(id: string): readonly string[];
  /** Tokens of what always goes in for some units: their text, with the lines that touch them. */
  coreTokens(ids: readonly string[]): number;
  /** What the other blocks of one part may use together (`packBudget`), before the plan lowered it to fit; null: no limit. */
  room: number | null;
  /** The most tokens of code in one part by the settings' and the intake's budget, whatever the room. */
  codeCap: number;
}

/** The pick of a file on the person's computer (Wave 16b): what the person asked for, and what the pack made of it. */
interface LocalState {
  want?: string;
  pickable?: BmoPickableLocalFile[];
  read?: PickedFile;
}

/** The file on the person's computer a level is asked with (Wave 15b): one that the guided import names, on a direct run only. */
function pickForImport(env: BmoEnv, variant: Variant, i: InterviewForPrompt, path: string): NonNullable<Told["picked"]> {
  if (variant !== "direct") throw new ModelError(PICK_DIRECT_ONLY);
  if (!i.local.some((f) => f.path === path)) throw new ModelError(PICK_NOT_ATTACHED);
  if (!env.readLocal) throw new ModelError(PICK_NOT_HERE);
  return { path, name: localFileName(path), ...env.readLocal(path) };
}

/** A plan's fields for the pick: the files a person may pick (only where reading one is allowed) and the one read. */
const localFields = (env: BmoEnv, l: LocalState): Pick<Planned, "pickableLocalFiles" | "localFile"> => ({
  ...(env.readLocal && l.pickable?.length ? { pickableLocalFiles: l.pickable } : {}),
  ...(l.read ? { localFile: l.read } : {}),
});

/** How a plan is built: the settings' budget, the model's context window and the variant. The callers with BMO settings make it with `planOptionsOf`. */
export interface PlanOptions {
  /** The settings' budget: it caps the code and what dp fills the prompt up to and, while no window is known, sets the size over which a run is refused. */
  passBudgetTokens?: number;
  /** The context window of the model the prompt goes to (Wave 14a); null or absent: not known ("limit not set"). */
  window?: WindowOptions["window"];
  /** With a window: the caps on the reply besides the task's own. */
  replyCaps?: WindowOptions["replyCaps"];
  /**
   * The evaluation only: the prompt is built from the budget alone, whatever the window (so every model gets the same prompts);
   * a known window still sets the size over which it is refused and the reply's cap.
   */
  fixedPrompt?: boolean;
  /** `planTask` only, with a window: fill up to this and no more (`refillFor`). */
  fillTokens?: number;
  /** "direct" (default): the backend gets only the prompt. "handoff": the prompt is written for a person's own agent. */
  variant?: Variant;
  /** help: the help sections to search (default: `loadCorpus()`, dp's own docs). Tests give their own. */
  helpCorpus?: HelpSection[];
  /** `turns.ts` only (Wave 33), without a budget or a window: read what a split of the question is measured from, more code files than one prompt takes. */
  measure?: boolean;
  /** `turns.ts` only (Wave 33): the units of the import being split, so the scan is read once for all of its parts. */
  importUnits?: ImportUnits;
  /**
   * import-level (Wave 15b): what the prompt is told of the guided import, in place of what is stored now. For the parts of one level
   * (all are told the same), for the reply to a written prompt (what that prompt was told, `readTold`), and for the evaluation.
   */
  interview?: InterviewForPrompt;
  /**
   * explain with a `call` (Wave 29): what the prompt holds of it, instead of what the run log has now. For the reply to a written prompt (what
   * that prompt held, `readWrittenCall`), and for the second look of one plan. Only used where the caller may see calls at all.
   */
  call?: CallPlan;
  /** Pieces that a search found for this very request (Wave 14b, `planWithSearch`). */
  found?: Found;
  /**
   * The digests of the code read for this very request (Wave 22, `planWithSearch`): looking at them waits, and planning does not. Never used for a
   * role with a "Cannot see" list, whoever passes them.
   */
  digests?: Digests | null;
}

/**
 * The plan options these settings give: the budget, the context window with its reply caps, and the variant. `handoff`: BMO's
 * handoff writes the prompt for the person's own agent (the window typed for the handoff counts, whatever the settings'
 * backend); `command`: the settings' own program runs it. `reported`: what the local runtime says of the model's window
 * (localRuntime.ts `reportedWindow`), read again for every preview and every run.
 */
export function planOptionsOf(s: BmoSettings, o: { reported?: number | null; handoff?: boolean; command?: boolean } = {}): PlanOptions {
  return {
    passBudgetTokens: s.passBudgetTokens,
    ...windowOptionsOf(s, { reported: o.reported ?? null, handoff: !!o.handoff }),
    ...(o.handoff || o.command ? { variant: "handoff" as const } : {}),
  };
}

/** The sizes a plan's context carries: the refusal limit, what dp fills up to and, with a known window, its limits. */
type Sizes = Pick<TaskContext, "maxInputTokens" | "packTokens" | "limits">;

function sizesOf(task: Task<unknown>, o: PlanOptions): Sizes {
  const fill = o.passBudgetTokens === undefined ? undefined : runTokenLimit(o.passBudgetTokens);
  if (!o.window) return fill === undefined ? {} : { maxInputTokens: fill };
  const limits = limitsFor(o.window, { task: task.maxOutputTokens, ...o.replyCaps });
  return { limits, maxInputTokens: limits.inputTokens, packTokens: o.fixedPrompt ? (fill ?? limits.inputTokens) : Math.min(fill ?? Infinity, limits.inputTokens, o.fillTokens ?? Infinity) };
}

/** Whether the context window is what limits a prompt, and not the settings' budget. */
const windowBinds = (sizes: Sizes, o: PlanOptions): boolean => !!sizes.limits && (o.passBudgetTokens === undefined || sizes.limits.inputTokens < runTokenLimit(o.passBudgetTokens));

/** The help task reads no model and no code: only the question ("text") is taken. */
const HELP_SECTIONS = 6;

const draftOf = (env: BmoEnv): string => {
  if (!env.view.ref.startsWith("draft:")) throw new ModelError("This task works on a draft: select one first (header X-DP-Model: draft:<id>, or --draft).");
  const id = env.view.ref.slice("draft:".length);
  env.drafts.info(id); // NotFound for an unknown draft
  return id;
};

function lensOf(src: ModelSource, name: string | undefined): Lens {
  if (!name) throw new ModelError('Say which lens the answer is for ("lens": its name or ID); it decides which sections of the model are sent.');
  const all = lensesOf(src.sidecar);
  // The Overview lens of 0.6 is gone: asked for by its ID or name (and not a lens of the project), it means Architect.
  const hit = all.find((l) => l.id === name) ?? all.find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? (REMOVED_LENS_IDS.includes(name.toLowerCase()) ? ARCHITECT : undefined);
  if (!hit) throw new ModelError(`There is no lens "${name}". Lenses: ${all.map((l) => l.name).join(", ")}.`);
  return hit;
}

function diagramFor(env: BmoEnv, key: string): Diagram {
  const d = diagramOf(env.view.src, key, env.view.code);
  if (!d) throw new NotFound(`No diagram ${key}`);
  return d;
}

/** One relationship as text (the explain task's subject): its ends, label, technology, kind, code. Sensitive items are left out. */
export function relationshipText(src: ModelSource, id: string, sections: readonly string[] = [], idx = buildIndex(src.workspace)): string {
  const r = idx.relationships.get(id);
  if (!r) throw new NotFound(`No relationship ${id}`);
  const s = relationshipSummary(r);
  const end = (e: string) => `${e} ${JSON.stringify(idx.elements.get(e)?.name ?? e)}`;
  const out = [`Relationship: ${s.id}`, `From: ${end(s.sourceId)}`, `To: ${end(s.destinationId)}`, `Label: ${JSON.stringify(s.description)}`];
  if (s.technologies.length) out.push(`Technology: ${s.technologies.join(", ")}`);
  if (s.kind) out.push(`Kind: ${s.kind}`);
  if (s.format) out.push(`Data format: ${s.format.replace(/\s+/g, " ").trim().slice(0, 300)}`);
  if (s.dataAccess.length) out.push(`Data it accesses: ${s.dataAccess.map(accessPhrase).join("; ")}`);
  if (s.condition) out.push(`Condition: ${conditionPhrase(s.condition)}`);
  if (s.contracts.length) out.push(`Contract: ${contractListText(s.contracts)}`);
  if (s.stages.length)
    out.push(
      "Stages:",
      ...s.stages.map(
        (st) =>
          `- ${JSON.stringify(st.name)}${st.technologies?.length ? ` [${st.technologies.join(", ")}]` : ""}${st.description ? `: ${st.description.replace(/\s+/g, " ").trim().slice(0, 400)}` : ""}`,
      ),
    );
  // Its note is not here: notes go in the notes block, whole and whatever the lens (packNotes.ts, REC-03).
  if (sections.includes("code") && s.codePaths.length) out.push(`Code: ${s.codePaths.join(", ")}`);
  if (sections.includes("code") && s.codeFrom) out.push(`Leaves the source in: ${s.codeFrom}`);
  if (sections.includes("code") && s.codeTo) out.push(`Arrives in the destination in: ${s.codeTo}`);
  if (sections.includes("code") && s.endpoints.length) out.push(`Endpoints: ${s.endpoints.map((e) => `${e.method} ${e.path}`).join(", ")}`);
  return asLines(out);
}

/** Problems dp can see without a model: relationships with no real label, elements with no description, containers and components with no technology. */
export function diagramLints(d: Diagram): string[] {
  if (d.level === "code") return [];
  const out: string[] = [];
  const names = new Map(d.nodes.map((n) => [n.id, n.name]));
  for (const e of d.edges) {
    if (e.derived || e.ghost) continue;
    const t = e.description.trim();
    if (saysNothing(t)) out.push(`The relationship "${names.get(e.source) ?? e.source}" -> "${names.get(e.target) ?? e.target}" has ${t ? `only the label "${t}"` : "no description"}.`);
  }
  for (const n of d.nodes) {
    if (!n.inScope) continue;
    if (!n.description?.trim()) out.push(`The ${n.kind} "${n.name}" has no description.`);
    if ((n.kind === "container" || n.kind === "component") && !n.technologies?.length) out.push(`The ${n.kind} "${n.name}" has no technology.`);
  }
  return out;
}

const MAX_LINTS = 60;

/** The rules of the presets a team chose, and the one of "C4 basics" that says many findings in one line and that `diagramLints` does not say. */
const BY_TITLE: readonly RuleId[] = [...CHOSEN_RULES, "c4/unconnected"];

/**
 * The lint lines of the `challenge` task: model problems that touch the diagram, then the computable checks (`diagramLints`). Those
 * are all a draft has, so they say what is empty on every version, and the rules that say the same are left out of `dp check` here:
 * nothing is said twice. A line of `dp check` touches the diagram when it names one of its boxes in quotes. The rules in `BY_TITLE` say
 * many findings in one line, without quotes, so each of those is asked what it is about, and told by its title.
 */
function challengeLints(env: BmoEnv, d: Diagram): string[] {
  // checkProject reads the main model, its drafts and the code mapping; another version has only its own load errors.
  let check: Pick<CheckResult, "errors" | "modelErrors" | "warnings" | "findings">;
  if (env.view.ref === "main" && env.sight) check = checkSeen(env);
  else if (env.view.ref === "main") {
    // The key-code lines come with the same gate as BMO's excerpts: a closed file is never named as missing or found.
    const gate = searchGate(env);
    // The names of sensitive items can be secrets, so a context pack leaves them out (`dp.sensitive`); so does this.
    const leaveOut = ["descriptions", "technology", "labels", "security/unencrypted-sensitive"] as const;
    const keyCode = "problem" in gate ? gate : { source: env.view.code, gate };
    check = checkProject(env.project, { noFolderPath: true, leaveOut, noLines: BY_TITLE, keyCode, noLinesExpected: env.noLinesExpected });
  } else {
    const errors = [...env.view.src.loadErrors];
    check = { errors, modelErrors: errors, warnings: [], findings: [] };
  }
  const names = d.nodes.map((n) => `"${n.name}"`);
  const touches = (w: string) => names.some((n) => w.includes(n));
  // A finding a team made a "Problem" is about one thing, as a warning is: only what touches the diagram is told.
  const raised = check.errors.slice(check.modelErrors.length);
  const [boxes, lines] = [new Set(d.nodes.map((n) => n.id)), new Set(d.edges.flatMap((e) => e.relationshipIds))];
  const isHere = ({ target, evidence }: Finding): boolean =>
    (target.type === "relationship" ? lines.has(target.id) : target.type === "diagram" ? target.id === d.key : target.type === "element" && boxes.has(target.id)) ||
    evidence.some((e) => e.element !== undefined && boxes.has(e.element));
  // For a person with a rule no finding is a line of `checkProject`, so each of them is told by its title.
  const byTitle = (rule: string): boolean => !!env.sight || BY_TITLE.some((r) => r === rule);
  const chosen = (severity: Finding["severity"]): string[] => check.findings.filter((f) => f.severity === severity && !f.acknowledged && byTitle(f.rule) && isHere(f)).map((f) => f.title);
  const found = [
    ...check.modelErrors.map((e) => `Model problem: ${e}`),
    ...[...raised.filter(touches), ...chosen("error")].map((e) => `Problem: ${e}`),
    ...[...check.warnings.filter(touches), ...chosen("warning")].map((w) => `Warning: ${w}`),
  ];
  const ofDiagram = diagramLints(d);
  const cut = (list: string[], most: number): string[] => (list.length > most ? [...list.slice(0, most), `(and ${list.length - most} more)`] : list);
  // Neither of the two pushes the other one out: each has half the room, and what the other one leaves of its half.
  const half = MAX_LINTS / 2;
  return [...cut(found, Math.max(half, MAX_LINTS - ofDiagram.length)), ...cut(ofDiagram, Math.max(half, MAX_LINTS - found.length))];
}

/**
 * What `checkProject` gives for a person whose role has a rule (Wave 19): the checks of the model alone, which leave out what tells of
 * something hidden. The other checks read files and records that nobody asked whether the person may see them. Of an empty field the diagram's
 * own lints tell (`checkProject` has only a number), and what is sensitive is not named.
 */
function checkSeen({ view: { src }, noLinesExpected }: BmoEnv): Pick<CheckResult, "errors" | "modelErrors" | "warnings" | "findings"> {
  const errors = src.loadErrors;
  const findings = modelRun(src, { noLinesExpected }).run.items.map((i) => i.finding);
  return { errors, modelErrors: errors, warnings: [], findings: findings.filter((f) => !isGap(f.rule) && !NAMELESS.has(f.rule)) };
}

/** The base of a draft and the draft as the person sees them, and the code of both. */
function draftSides(env: BmoEnv, id: string): { base: ModelSource; draft: ModelSource; code: NonNullable<Parameters<typeof diffModels>[3]> } {
  const [base, draft] = [env.drafts.base(id), env.drafts.get(id)];
  const planned = [...env.drafts.codePlan(id).files().keys()];
  if (!env.sight) return { base, draft, code: { before: env.disk, after: env.drafts.code(id), planned } };
  const [was, is] = [env.sight.see(base, draft), env.sight.see(draft, base)];
  const after = codeSeenIn(env.project, env.view.code, is);
  const closed = closedIn(after)!;
  return { base: was, draft: is, code: { before: codeSeenIn(env.project, env.disk, is), after, planned: planned.filter((p) => !closed(p)) } };
}

/** The changes of a draft against the main model it was made from: what the changes panel shows, and the same as Markdown. */
function draftChanges(env: BmoEnv, id: string): DraftChangesInput {
  const { base, draft, code } = draftSides(env, id);
  const cs = withoutMarks(diffModels(base, draft, "base", code));
  const info = draftWords(env, id);
  return {
    draft: { title: info.title, ...(info.description ? { description: info.description } : {}) },
    changes: cs,
    markdown: diffMarkdown(cs, base, draft, "the main model when the draft was made", `the draft "${info.title}"`),
  };
}

/**
 * How many code files one question opens at most (Wave 33): 24 for one or two objects, 12 more for each further one, and never
 * more than 200 (their text is read, masked and measured for every preview: about a millisecond each).
 */
export const askFiles = (objects: number): number => Math.min(200, Math.max(OBJECT_FILES, 12 * objects));

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const MAX_PART_RELATIONSHIPS = 80;
/** Docs are ranked by these many names of the subject at most. */
const MAX_DOC_TERMS = 30;

/**
 * What a text prompt holds besides its core blocks, for some objects: the decisions about them, scan facts and code
 * excerpts under their code paths (when the lens shows code), and Markdown doc sections that mention them (not lens
 * limited), each with what was left out and why. Everything is read through the file gate and redacted.
 */
function extrasFor(
  env: BmoEnv,
  o: {
    ids: string[];
    /** The subjects whose fields the manifest names when the pack leaves them out (screen parity): an explained object, the objects referred to. */
    fieldsOf?: string[];
    codePaths: string[];
    terms: string[];
    sections: readonly string[];
    lensName: string | null;
    code: boolean;
    facts: boolean;
    docs: boolean;
    selectedDocs?: string[];
    /** ask: the keys of what a person asked to have in whole (`include`). */
    include?: readonly string[];
    codeCap?: number;
    /** Tokens the context window leaves for the code block, when it is known (`codeRoomOf`). */
    codeRoom?: number;
    /** Files to rank first among the code excerpts (propose-key-code: the pinned and the hinted files), before the code paths. */
    firstFiles?: string[];
    /** How the excerpts are cut (resolve-imports), from the code budget in tokens. */
    excerpts?: (budgetTokens: number) => Pick<ObjectExcerptOptions, "maxFiles" | "maxFileBytes" | "keep">;
    /** ask (Wave 33): whose code a file is, by object ID, for the splitter. */
    ownerOf?: (rel: string) => readonly string[];
    /** ask: how many files are opened at most (`askFiles`), the files that go in whatever the size, and the paths that are another part's. */
    files?: Pick<ObjectExcerptOptions, "maxFiles" | "must" | "skip">;
    /** ask: no budget for the code at all (the build a split is measured from). */
    noCodeCap?: boolean;
    /** With a small context window: the part of the code's room one file may take (default half). */
    fileShare?: number;
    /** What a search found (Wave 14b), and the tokens the code block has in this prompt, whatever else limits it (`codeShareOf`). */
    found?: Found | undefined;
    codeShare?: number | undefined;
  },
): PackExtras {
  const src = env.view.src;
  const leftOut: LeftOut[] = [];
  const out: PackExtras = { leftOut };
  // Decisions: every decision record about one of the objects, by number.
  const seen = new Set<string>();
  const decs: Decision[] = [];
  const about = new Map<string, string[]>();
  for (const id of o.ids)
    for (const d of decisions.decisionsAbout(src.decisions, id)) {
      if (d.error) continue;
      if (!seen.has(d.id) && seen.add(d.id)) decs.push(d);
      about.set(d.id, [...(about.get(d.id) ?? []), id]);
    }
  decs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (decs.length) out.decisions = decs.map((d) => ({ ...decisionItem(d), of: about.get(d.id)! }));
  const ownerOf = o.ownerOf ?? (() => []);
  const paths = [...new Set(o.codePaths.map((p) => trimSlashes(p.replace(/\\/g, "/"))).filter((p) => p && p !== "."))];
  const showsCode = o.sections.includes("code");
  const found = o.code && showsCode && o.found?.pieces.length ? o.found.pieces : null;
  const gate = (o.code && (paths.length || found) && showsCode) || (o.docs && (o.terms.length || o.selectedDocs?.length)) ? fileGate(env) : null;
  let docs: DocItems | null = null;
  if (o.docs && gate && !("problem" in gate) && (o.terms.length || o.selectedDocs?.length) && env.view.code.hasRoot) {
    const codeRoot = realCodeRoot(env.project);
    docs = docItems(env.view.code, gate.gate, {
      terms: o.terms.slice(0, MAX_DOC_TERMS),
      // The walk does not go into them; the gate refuses them anyway (a picked doc, a link), on the real path too.
      skip: codeRoot === null ? [] : ownFolders(realLoose(env.project.root), codeRoot),
      ...(o.selectedDocs ? { selected: o.selectedDocs } : {}),
    });
  }
  if (o.code && (paths.length || found)) {
    if (!showsCode) leftOut.push({ what: "code excerpts", reason: `lens: the lens "${o.lensName ?? "of this task"}" does not show code`, block: "code" });
    else if (gate && "problem" in gate) leftOut.push({ what: "code excerpts", reason: `not opened: ${gate.problem}`, block: "code" });
    else if (!env.view.code.hasRoot) leftOut.push({ what: "code excerpts", reason: `not opened: ${whyNoCode(env.view.code) ?? `there is no code to read in ${env.view.code.label}`}`, block: "code" });
    else if (gate) {
      const cap = o.noCodeCap ? Infinity : Math.min(o.codeCap ?? Infinity, gate.intake.settings.passBudgetTokens, o.codeRoom ?? Infinity);
      // In a small context window one file may take half of the room: a longer one is cut there, and not left out whole.
      const oneFile = Math.floor(cap * 4 * (o.fileShare ?? 0.5));
      const small = cap === o.codeRoom && oneFile < OBJECT_FILE_BYTES;
      const half = small ? { maxFileBytes: oneFile } : {};
      // Hint paths come from the file listing, but a stored key code path may be hand-edited, or left from code paths that
      // have changed since: each is made a clean relative path first, and only a file under the element's code paths is kept
      // (a path outside the code folder or the code paths, or a folder, is left out).
      const firsts = (o.firstFiles ?? []).map(cleanRel).filter((p): p is string => !!p && pathsCover(o.codePaths, p) && env.view.code.kind(p) === "file");
      const ex = objectExcerpts(env.view.code, gate.intake, [...new Set([...firsts, ...paths])], {
        budgetTokens: cap,
        ignore: gate.ignore,
        own: gate.own,
        ...half,
        ...o.files,
        // Beside the files of an object they take a part of the room; for a question that names nothing they are all the code there is.
        ...(found ? { found: { pieces: found, tokens: Math.min(cap, o.codeShare ?? Infinity) * (paths.length ? FOUND_SHARE : 1) } } : {}),
        ...o.excerpts?.(cap),
      });
      let { entries } = ex;
      /** The lines of a file that a section of the docs shows: they are not missing from the code. */
      let inDocs = (_path: string): [number, number][] => [];
      if (found && docs) {
        const once = sentOnce(entries, docs, o.found?.noRoom ?? new Set(), new Set(o.include));
        ({ entries } = once);
        docs = { ...docs, items: once.sections, leftOut: once.leftOut };
        inDocs = (path) => once.sections.filter((d) => d.path === path).map((d) => linesOf(d.sent!));
      }
      // A file may have further excerpts from later lines: each is an item of its own.
      out.code = entries.map((e) => ({ ...fileItem(e), of: ownerOf(e.sent.path) }));
      if (!entries.length) delete out.code;
      if (cap !== Infinity) out.codeCapTokens = cap;
      for (const l of ex.leftOut) {
        const more = l.path === "(more files)";
        const closed = l.reason.startsWith("not opened");
        leftOut.push({
          what: more ? "more files under the code paths" : `the file ${l.path}`,
          reason: closed ? (env.sight ? withoutGlob(l.reason) : l.reason) : `budget: ${l.reason.replace(/^did not fit in the budget of/, "did not fit in the code budget of")}`,
          block: "code",
          ...(closed ? {} : { by: l.reason.startsWith("did not fit") ? ("cap" as const) : ("files" as const) }),
          ...(more ? {} : { key: `file:${l.path}`, of: ownerOf(l.path) }),
        });
      }
      for (const { sent, unsent } of ex.entries) {
        if (!unsent) continue;
        const ranges = notIn(unsent.ranges, inDocs(sent.path));
        if (!ranges.length) continue;
        const lines = ranges.map(([from, to]) => `${from}-${to}`).join(", ");
        const reason = unsent.found
          ? "budget: only what a search found of it is sent"
          : unsent.after
            ? `budget: cut after line ${unsent.after}`
            : "budget: its first lines did not fit in the code budget";
        const why = unsent.found ? { by: unsent.found } : small ? { small } : {};
        leftOut.push({ what: `${sent.path}, lines ${lines}`, reason, block: "code", cut: true, ...why, key: `file:${sent.path}`, of: ownerOf(sent.path) });
      }
    }
  }
  // Scan facts about the code paths (dp's own scan; only when the lens shows code). The scan read the whole code folder, so a person with a rule gets none.
  // A path that was closed after the scan is closed here too (COD-03), and when dp cannot read what is closed, no fact goes in.
  const rules = o.facts && paths.length && showsCode && !env.sight ? (gate ?? fileGate(env)) : null;
  if (rules && !("problem" in rules)) {
    const ev = readEvidence(env.project.root);
    const open = openPaths(rules.intake, rules.ignore);
    const under = (p: string) => paths.some((r) => p === r || p.startsWith(`${r}/`));
    // A file by the file gate too: its name, and where a link leads.
    const mayName = (f: Fact) => isFactOpen(open, f) && (f.kind === "component-dir" || rules.gate.closedBy(f.path) === null);
    const facts = (ev ? openOnly(ev, rules.intake).facts : [])
      .filter((f) => !squashSpace(f.id).startsWith(DIGEST_REF) && under(f.path) && mayName(f))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (facts.length) out.facts = facts.filter((f) => !o.files?.skip?.(f.path)).map((f) => ({ ...factItem(f.id, factLine(f), f.path), of: ownerOf(f.path) }));
    if (!out.facts?.length) delete out.facts;
  }
  if (o.docs && gate && (o.terms.length || o.selectedDocs?.length)) {
    if ("problem" in gate) leftOut.push({ what: "Markdown docs", reason: `not opened: ${gate.problem}`, block: "docs" });
    else if (docs) {
      if (docs.items.length) out.docs = docs.items;
      leftOut.push(...docs.leftOut);
    }
  }
  for (const id of o.fieldsOf ?? []) leftOut.push(...fieldLeftOuts(src.workspace, id, o.sections, o.lensName).map((l) => ({ ...l, of: [id] })));
  return out;
}

/**
 * The excerpts and the doc sections without the lines that a search found of a doc and a section shows too: a section that holds all of a piece,
 * or the other way round, goes in alone, and of two that overlap the piece goes in without the lines of the section. A section that something was
 * found in comes before the others, but for those of a doc that a person picked. A note on a cut section names only lines that no piece shows.
 * `asked`: the keys of the items that a person asked for by name, whose sections stay whole (and always have room, so none is in `noRoom`).
 */
function sentOnce(entries: readonly ObjectExcerpt[], docs: DocItems, noRoom: ReadonlySet<string>, asked: ReadonlySet<string>): { entries: ObjectExcerpt[]; sections: PackItem[]; leftOut: LeftOut[] } {
  const holds = (a: Sent, b: Sent): boolean => {
    const [[a1, a2], [b1, b2]] = [linesOf(a), linesOf(b)];
    return a.path === b.path && a1 <= b1 && a2 >= b2;
  };
  const overlap = (a: Sent, b: Sent): boolean => {
    const [[a1, a2], [b1, b2]] = [linesOf(a), linesOf(b)];
    return a.path === b.path && a1 <= b2 && b1 <= a2;
  };
  const first = (d: PackItem): PackItem => ({ ...d, rank: Math.min(d.rank ?? 0, -1) });
  let sections = docs.items;
  const gone: PackItem[] = [];
  const kept = entries.flatMap((e) => {
    const { found } = e.sent;
    if (!found) return [e];
    const making = sections.filter((d) => noRoom.has(d.key) && overlap(d.sent!, e.sent));
    gone.push(...making);
    sections = sections.filter((d) => !making.includes(d));
    if (sections.some((d) => holds(d.sent!, e.sent))) {
      sections = sections.map((d) => (holds(d.sent!, e.sent) && !d.sent!.found ? { ...first(d), sent: { ...d.sent!, found } } : d));
      return [];
    }
    sections = sections.filter((d) => asked.has(d.key) || !holds(e.sent, d.sent!));
    const beside = sections.filter((d) => overlap(d.sent!, e.sent));
    sections = sections.map((d) => (beside.includes(d) ? first(d) : d));
    return pieceWithout(
      e,
      beside.map((d) => linesOf(d.sent!)),
    );
  });
  const shown = (path: string): [number, number][] => kept.filter((e) => e.sent.found && e.sent.path === path).map((e) => linesOf(e.sent));
  const leftOut = docs.leftOut.flatMap((l) => {
    const cut = docs.cuts.find((c) => c.note === l);
    if (!cut) return [l];
    if (gone.some((d) => d.path === cut.path && linesOf(d.sent!)[1] === cut.lines[0] - 1)) return [];
    const ranges = notIn([cut.lines], shown(cut.path));
    return ranges.length ? [{ ...l, what: `${cut.label}, lines ${ranges.map(([a, b]) => `${a}-${b}`).join(", ")}` }] : [];
  });
  leftOut.push(...gone.map((d): LeftOut => ({ what: d.what, reason: "budget: only what a search found of it is sent", block: "docs", by: "share", key: d.key })));
  return { entries: kept, sections, leftOut };
}

/** Names and IDs to rank doc sections by: the objects' own names and IDs. */
function termsOf(src: ModelSource, ids: string[]): string[] {
  const idx = buildIndex(src.workspace);
  const out: string[] = [];
  for (const id of ids) {
    const el = idx.elements.get(id);
    if (el) out.push(el.name, id);
    else if (idx.relationships.has(id)) {
      const r = idx.relationships.get(id)!;
      for (const e of [r.sourceId, r.destinationId]) if (idx.elements.has(e)) out.push(idx.elements.get(e)!.name);
    }
  }
  return [...new Set(out)];
}

/** The element IDs among `ids`. */
const elementsOf = (src: ModelSource, ids: string[]): string[] => {
  const idx = buildIndex(src.workspace);
  return ids.filter((id) => idx.elements.has(id));
};

/** The IDs a diagram shows: its boxes in scope and the relationships of its lines. */
const diagramIds = (d: Diagram): string[] => [
  ...new Set([...d.nodes.filter((n) => n.inScope && !n.ghost).map((n) => n.id), ...d.edges.filter((e) => !e.derived && !e.ghost).flatMap((e) => e.relationshipIds)]),
];

/** A flow's step samples are left out on purpose: say so when it has any. */
const STEP_DATA_KEY = "dp.stepData";
const flowLeftOut = (d: Diagram): LeftOut[] =>
  d.flow?.steps.some((s) => s.example) ? [{ what: `${STEP_DATA_KEY} of ${d.key}`, reason: "left out on purpose: sample payloads may hold real data" }] : [];

const withExtra = (x: PackExtras, more: LeftOut[]): PackExtras => ({ ...x, leftOut: [...(x.leftOut ?? []), ...more] });

/** What notes, sticky notes and comment threads a pack holds (REC-03): about some objects, or about one diagram. */
interface PeopleScope {
  /** Objects whose notes go in, best first. */
  noteIds: string[];
  /** Objects whose sticky notes (on any diagram) go in. */
  stickyOn: string[];
  /** Objects whose threads go in, with the notes placed on a diagram next to them. */
  threadIds: string[];
  /** A diagram whose sticky notes and threads go in. */
  diagram?: string;
  /** ask: the project's roles too. */
  roles?: boolean;
  /** One part of a split question (Wave 33): whether an object that a sticky note or a placed comment sits on is this part's. A picked thread that is not is left out quietly: another part has it. */
  part?: (id: string) => boolean;
}

/** The project's threads as one read of `architecture/comments/` (none when it cannot be read: the comments routes say why). */
function threadsOf(env: BmoEnv): readonly CommentThread[] {
  if (env.comments) return env.comments;
  try {
    return new CommentStore(commentsPath(env.project.root), { readOnly: true }).list();
  } catch {
    return [];
  }
}

/** What a person with a rule reads beside the version, and a prompt can hold: the threads as they see them, and the words of the draft they are in. */
function readBeside(env: BmoEnv): unknown {
  const { src, ref } = env.view;
  if (!isVisibleModel(src)) return null;
  return [threadsOf(env).map(seenThreadsIn(src.workspace, src.hidden)), ref.startsWith("draft:") ? draftWords(env, ref.slice("draft:".length)) : null];
}

/**
 * The notes, sticky notes, comment threads (and for ask the roles) of a scope, as pack items, and the threads a person
 * may still pick. `picked`: the `threads` selector, each a thread about the scope (a ModelError says which is not).
 */
function peopleExtras(env: BmoEnv, scope: PeopleScope, picked: readonly string[] = []): { extras: PackExtras; pickable: BmoPickableThread[] } {
  const ws = env.view.src.workspace;
  const hidden: VisibilityRule = visibilityOf(env.view.src);
  const idx = buildIndex(ws);
  const extras: PackExtras = {};
  const notes = noteItems(ws, scope.noteIds);
  if (notes.length) extras.notes = notes;
  const seen = new Set<string>();
  const mine = scope.part ?? (() => true);
  const stickies = [...(scope.diagram ? diagramStickyItems(ws, scope.diagram).filter((it) => (it.ids ?? []).every(mine)) : []), ...objectStickyItems(ws, scope.stickyOn)].filter(
    (it) => !seen.has(it.key) && seen.add(it.key),
  );
  if (stickies.length) extras.stickies = stickies;
  const ids = new Set(scope.threadIds);
  const exists = targetsIn(ws);
  const nameOf = targetNamesIn(ws);
  const words = (id: string) => (hidden.ids.has(id) ? "a hidden element" : objectWords(idx, id));
  const authors = env.authors ?? authorLookupFromFiles(env.project.root);
  const threads = threadsOf(env);
  const about = (t: CommentThread): boolean =>
    exists(t.target) &&
    (t.target.type === "diagram" ? (t.target.id === scope.diagram && (!t.anchor || mine(t.anchor.id))) || (!!t.position && !!t.anchor && ids.has(t.anchor.id)) : ids.has(t.target.id));
  const c = commentItems(
    threads,
    {
      about,
      targetText: (t) => (t.target.type === "diagram" ? `the diagram ${JSON.stringify(nameOf(t.target))} (key ${t.target.id})` : words(t.target.id)),
      placedText: (t) => (t.position ? `Placed on that diagram${t.anchor && (idx.elements.has(t.anchor.id) || idx.relationships.has(t.anchor.id)) ? `, next to ${words(t.anchor.id)}` : ""}.` : null),
    },
    authors,
    scope.part ? picked.filter((id) => threads.some((t) => t.id === id && about(t))) : picked,
  );
  // Whose thread it is, for the splitter: its object, or the one a note placed on a diagram sits next to.
  const on = new Map(threads.map((t) => [t.id, t.target.type === "diagram" ? t.anchor?.id : t.target.id]));
  if (c.items.length) extras.comments = c.items.map((it) => ({ ...it, of: [on.get(it.id!)].filter((x): x is string => x !== undefined && !hidden.ids.has(x)) }));
  if (scope.roles) {
    extras.roles = [rolesItem(rolesFor(env.project.root), authors.signIn)];
  }
  return { extras, pickable: c.pickable };
}

/**
 * The attached-files block (Wave 16a, COD-11): the files attached to what the extras already hold (the objects, the
 * diagram or flow, and the decisions, notes, sticky notes and comment threads placed in them), merged into the extras
 * with what is left out of them. `objects`: the elements and relationships the pack carries.
 */
function withAttached(env: BmoEnv, x: PackExtras, objects: readonly string[], diagram?: string, local?: LocalState): PackExtras {
  const src = env.view.src;
  const byId = new Map(src.decisions.filter((d) => !d.error).map((d) => [d.id, d]));
  const decisions = (x.decisions ?? []).flatMap((it) => (it.id && byId.has(it.id) ? [byId.get(it.id)!] : []));
  const held = new Set((x.comments ?? []).flatMap((it) => (it.id ? [it.id] : [])));
  const threads = held.size ? threadsOf(env).filter((t) => held.has(t.id)) : [];
  const ids = (items: readonly PackItem[] | undefined) => (items ?? []).flatMap((it) => (it.id ? [it.id] : []));
  let store = env.attachments ?? null;
  if (!store) {
    try {
      store = new AttachmentStore(attachmentsPath(env.project.root), { readOnly: true });
    } catch {
      store = null;
    }
  }
  const pick = local?.want !== undefined ? { path: local.want, ...(env.readLocal ? { read: env.readLocal } : {}) } : undefined;
  const a = attachedFiles(src.workspace, { objects, ...(diagram ? { diagram } : {}), notes: ids(x.notes), stickies: ids(x.stickies), decisions, threads }, store, pick);
  if (local) {
    local.pickable = a.pickable;
    if (a.picked) local.read = a.picked;
  }
  if (!a.items.length && !a.leftOut.length) return x;
  return { ...x, ...(a.items.length ? { attachedFiles: a.items } : {}), leftOut: [...(x.leftOut ?? []), ...a.leftOut] };
}

/** The notes and lines of a diagram as the people scope reads them: its boxes (not ghosts) and the relationships of its own lines. */
const diagramPeople = (d: Diagram): PeopleScope => ({
  noteIds: [...new Set([...d.nodes.filter((n) => !n.ghost).map((n) => n.id), ...d.edges.filter((e) => !e.derived && !e.ghost).flatMap((e) => e.relationshipIds)])],
  stickyOn: [],
  threadIds: [],
  diagram: d.key,
});

/** How often `fitPack` halves the range between what fits and what does not. */
const FIT_STEPS = 5;

/** What the task reads code for, where the code is the whole of it: a prompt that holds none of it is not worth sending. */
const ABOUT_CODE: Partial<Record<TaskId, string>> = { "propose-key-code": "any of the element's code", "resolve-imports": "any of the files the imports are in" };

/** Tokens the code block of a template gets: its share of what dp fills up to. Undefined: there is no limit, or no such block. */
function codeShareOf(template: Template<never>, variant: Variant, sizes: Sizes): number | undefined {
  const share = template.shares.code;
  const total = share === undefined ? null : packBudget((template as unknown as Template).system(variant), sizes);
  return share === undefined || total === null ? undefined : Math.floor(share * total);
}

/** The same in a known context window, where the excerpts are cut to it. */
const codeRoomOf = (template: Template<never>, variant: Variant, sizes: Sizes, fixedPrompt = false): number | undefined =>
  sizes.limits && !fixedPrompt ? codeShareOf(template, variant, sizes) : undefined;

/**
 * The pack a plan builds (undefined when the prompt cannot be built: the preview says why) and the context it is built with.
 *
 * A template gives each optional block a share of the room, and the parts that always go in (the subject, the question) come
 * on top. In a small context window the two together can be over the limit although the prompt fits with fewer notes, docs
 * or excerpts, so dp then lowers what it fills up to (`packTokens`) until the prompt fits (Wave 14a). When it does not fit even
 * with no optional block, that smallest prompt is the plan's, and the size check refuses it (`sizeRefusal`).
 */
function fitPack(task: Task<unknown>, inputs: unknown, ctx: TaskContext, fixedPrompt = false): { context: TaskContext; pack?: ContextPack; estTokens?: number } {
  const at = (context: TaskContext): { context: TaskContext; pack: ContextPack; estTokens: number } | null => {
    try {
      const { pack, estTokens } = buildWithRedaction(context.redaction, () => task.build(inputs, context));
      return { context, pack, estTokens };
    } catch {
      return null;
    }
  };
  // A part of a split question, and a call, are made to fit their limit, also when that is the settings' budget (Waves 33 and 29).
  const { part, call } = inputs as { part?: unknown; call?: unknown };
  const limit = fixedPrompt ? undefined : (ctx.limits?.inputTokens ?? (part || call ? ctx.maxInputTokens : undefined));
  let best = at(ctx);
  if (best && limit !== undefined && best.estTokens > limit && ctx.packTokens !== 0) {
    let low = 0;
    let high = ctx.packTokens ?? limit;
    best = at({ ...ctx, packTokens: low });
    // The list of what was left out is part of the prompt, so with many small items a fuller prompt can be the smaller one.
    for (let n = 1; n <= FIT_STEPS && best && best.estTokens > limit; n++) {
      const mid = Math.floor(high / 2 ** n);
      const b = at({ ...ctx, packTokens: mid });
      if (b && b.estTokens <= limit) [best, low, high] = [b, mid, mid * 2];
    }
    for (let n = 0; n < FIT_STEPS && best && best.estTokens <= limit; n++) {
      const mid = Math.floor((low + high) / 2);
      const b = at({ ...ctx, packTokens: mid });
      if (b && b.estTokens <= limit) [best, low] = [b, mid];
      else high = mid;
    }
  }
  return best ? { context: best.context, pack: best.pack, estTokens: best.estTokens } : { context: ctx };
}

/**
 * The task and its inputs, assembled from the selectors and the model: the one place that decides what a prompt
 * is made of. Throws ModelError / NotFound for a missing or wrong selector. `opts.passBudgetTokens`: the settings' budget,
 * which caps the code digest and sets what dp fills the prompt up to (`runTokenLimit`; the pack's budget is that size minus the
 * system text). The size over which a run is refused is the same, or what the context window leaves when it is known
 * (`opts.window`), which then also lowers what dp fills up to. `opts.variant`: "direct" (default) or "handoff".
 */
export function planTask(env: BmoEnv, sel: Selectors, opts: PlanOptions = {}): Planned {
  viewIn(env);
  // The build's redaction (Wave 25a): the person's choice and the project's own "not a secret" list (`.dp/` of the project,
  // in a hub too). Every file read and every build of this plan runs with it.
  const list = readNotSecret(env.project.root);
  const fresh = () => new RedactionScope({ sendAsIs: sel.sendAsIs ?? null, notSecret: list.entries, notSecretProblem: list.problem });
  const plan = (o: PlanOptions) => {
    const scope = fresh();
    return withRedaction(scope, () => planIn(env, sel, o, scope, fresh));
  };
  const first = plan(opts);
  const fill = refillFor(first);
  const made = fill === null ? first : plan({ ...opts, fillTokens: fill, ...(first.call ? { call: first.call } : {}) });
  return env.sight ? { ...made, builtFor: env.sight.rule.name } : made;
}

/**
 * What dp should fill up to so that the code goes in cut and not left out, or null when the plan is right as it is (Wave 14a).
 * The excerpts are cut to the code block's share before the parts that always go in are known. When those take so much of a
 * small context window that `fitPack` had to drop code for it, the plan is made once more from the room that is left beside them.
 */
function refillFor(p: Planned): number | null {
  const l = p.context.limits;
  if (!l || !p.pack?.manifest.leftOut.some((x) => x.block === "code" && x.by === "share")) return null;
  const bare = preview(p.task, p.inputs, { ...p.context, packTokens: 0 });
  const room = l.inputTokens - bare.estTokens;
  if (room <= 0) return null;
  // What the request asked for by key is in the bare prompt, and comes off what dp fills up to once more (`buildPack`).
  const asked = (p.inputs as { extras?: PackExtras }).extras?.include;
  const twice = asked?.size ? bare.pack.items.reduce((n, x) => n + (asked.has(x.key) && p.template.shares[x.block] !== undefined ? x.tokens : 0), 0) : 0;
  return fillFor(bare.system, room + twice);
}

/** `redaction`: the plan's own; `fresh`: a new one like it, for a task whose inputs are read more than once (`fitInputs`). */
function planIn(env: BmoEnv, sel: Selectors, opts: PlanOptions, redaction: RedactionScope, fresh: () => RedactionScope): Planned {
  const { passBudgetTokens } = opts;
  const variant: Variant = opts.variant ?? "direct";
  const task = getTask(sel.task) as Task<unknown>;
  const effect = EFFECT[sel.task];
  const sizes = sizesOf(task, opts);
  const { template, digests, digestExtras } = digestsIn(env, sel, opts.digests, variant, sizes);
  // Built on the first use and once: it reads the intake and the ignore list. With a problem there is none, and `importToDraft` leaves the key code out.
  let mainGate: CodeGate | null | undefined;
  const gateOfMain = (): CodeGate | null => {
    if (mainGate === undefined) {
      const g = searchGate({ project: env.project, view: { code: withoutOwnFolders(env.project, env.disk) } });
      mainGate = "problem" in g ? null : g;
    }
    return mainGate;
  };
  const mainContext = (r: RedactionScope = redaction): TaskContext => ({
    model: { workspace: env.project.workspace, sidecar: env.project.sidecar, decisions: env.project.decisions },
    code: withoutOwnFolders(env.project, env.disk),
    gate: gateOfMain(),
    variant,
    ...sizes,
    redaction: r,
  });
  /** `base`: the version a draft was made from, where the prompt tells of it. */
  const viewContext = (base?: ModelSource): TaskContext => ({
    model: { workspace: env.view.src.workspace, sidecar: env.view.src.sidecar, decisions: env.view.src.decisions },
    code: env.view.code,
    variant,
    ...sizes,
    redaction,
    ...(env.sight ? { hidden: visibilityOf(env.view.src, base, () => readBeside(env)) } : {}),
  });
  const noScope: Planned["scope"] = { diagram: null, lens: null };
  const codeRoom = codeRoomOf(template, variant, sizes, opts.fixedPrompt);
  const { found } = opts;
  const codeShare = found && codeShareOf(template, variant, sizes);
  const done = (p: Omit<Planned, "template" | "pack">): Planned => {
    const plan: Planned = { ...p, template, ...(template.output === "text" ? fitPack(p.task, p.inputs, p.context, opts.fixedPrompt) : {}), ...(digests ? { digests } : {}) };
    const about = ABOUT_CODE[sel.task];
    // No code was placed, and some was left out because of the window. Left out for the code budget of the intake, or closed or
    // missing: the manifest says so, as before.
    const cap = (p.inputs as { extras?: PackExtras }).extras?.codeCapTokens;
    const forWindow = (l: LeftOut) => l.block === "code" && (l.by === "share" || (l.by === "cap" && cap === codeRoom));
    if (about && windowBinds(sizes, opts) && plan.pack && !plan.pack.attachments.length && plan.pack.manifest.leftOut.some(forWindow)) plan.context = { ...plan.context, noRoomFor: about };
    return plan;
  };
  const src = env.view.src;
  switch (sel.task) {
    case "import-level":
    case "describe-to-model":
    case "suggest-labels": {
      needWhole(env);
      const req = parseHandoffRequest({
        task: sel.task,
        ...(sel.level ? { level: sel.level } : {}),
        ...(sel.container ? { container: sel.container } : {}),
        ...(sel.text !== undefined ? { text: sel.text } : {}),
      });
      const setup = opts.importUnits?.level?.setup ?? (req.task === "import-level" ? levelSetup(env.project, env.disk, req) : undefined);
      if (!setup) env.project.reloadIfChanged();
      // The reply to a written prompt: what people said no to since was still asked about.
      else if (!opts.importUnits && opts.interview?.rejected) setup.rejected = opts.interview.rejected;
      const units = opts.importUnits ?? (setup ? importUnits({ setup }) : req.task === "suggest-labels" ? importUnits({ labels: unlabelledRelationships(env.project.workspace) }) : null);
      const part = sel.part ? planImportPart(sel.part, units, sel.earlier ?? [], mainContext().model) : null;
      const narrow = req.task === "import-level" && req.level ? { narrow: narrowImport(req.level, !!sizes.limits) } : {};
      const context = (r: RedactionScope): TaskContext => ({ ...mainContext(r), ...(part ? { model: part.plan.model } : {}), ...narrow });
      const inputTokens = sizes.limits && !opts.fixedPrompt ? sizes.limits.inputTokens : undefined;
      let told: Told | undefined;
      let digestCap = passBudgetTokens;
      const local: LocalState = {};
      if (setup) {
        // Once, before the first build: every pass, and every part of a level, is told the same.
        const interview = opts.interview ?? { ...interviewFor(env.project, env.drafts, req), rejected: setup.rejected };
        const picked = sel.localFile === undefined ? undefined : pickForImport(env, variant, interview, sel.localFile);
        told = { interview, ...(picked ? { picked } : {}) };
        if (inputTokens === undefined) digestCap = digestCapOf({ setup, told, budget: passBudgetTokens, variant, sizes });
        if (variant === "direct") local.pickable = interview.local.filter((f) => PICK_TEXT.includes(extOf(f.path)));
      }
      const fit = fitInputs(env.project, env.drafts, env.disk, req, {
        ...(digestCap === undefined ? {} : { maxDigestTokens: digestCap }),
        ...(inputTokens === undefined ? {} : { inputTokens }),
        ...(setup ? { setup } : {}),
        ...(told ? { told } : {}),
        ...(part ? { part: part.inputs } : {}),
        fresh,
        context,
      });
      const { picked } = (fit.inputs as ImportLevelInput).personContext ?? {};
      if (picked) local.read = picked;
      return done({
        task,
        inputs: fit.inputs,
        context: context(fit.redaction),
        effect,
        scope: noScope,
        ...(units ? { importUnits: units } : {}),
        ...(part ? { importPart: part.plan } : {}),
        ...(digestCap === undefined ? {} : { digestCap }),
        ...(told ? { interview: told.interview } : {}),
        ...localFields(env, local),
        ...(sel.conversation ? { conversation: sel.conversation } : {}),
      });
    }
    case "explain": {
      if (sel.call !== undefined) {
        const { narrow, tooLarge, ...planned } = planCall(env, sel, sel.call, opts, viewContext(), { codeRoom, codeShare });
        // Too large whatever is left out: there is nothing to try.
        const { notBuiltTokens } = planned.call;
        return done({ task, context: { ...viewContext(), narrow, ...(tooLarge ? { packTokens: 0 } : {}), ...(notBuiltTokens === undefined ? {} : { notBuiltTokens }) }, effect, ...planned });
      }
      const given = [sel.diagram, sel.element, sel.relationship].filter((x) => x !== undefined).length;
      if (given !== 1) throw new ModelError('Say what to explain: exactly one of "diagram", "element" or "relationship".');
      const lens = lensOf(src, sel.lens);
      const sections = lens.visibleSections;
      const lensScope = { id: lens.id, name: lens.name };
      const base = { sections, lensName: lens.name, docs: true, ...(sel.docs ? { selectedDocs: sel.docs } : {}) };
      let inputs: ExplainInput;
      let diagram: Planned["scope"]["diagram"] = null;
      let pickable: BmoPickableThread[];
      let look: CodeLook | undefined;
      const local: LocalState = sel.localFile !== undefined ? { want: sel.localFile } : {};
      if (sel.diagram) {
        const d = diagramFor(env, sel.diagram);
        diagram = { key: d.key, title: d.title };
        const ids = diagramIds(d);
        const x = extrasFor(env, {
          ...base,
          ids,
          codePaths: [],
          terms: termsOf(src, elementsOf(src, ids)),
          code: false,
          facts: false,
        });
        const scope = diagramPeople(d);
        const people = peopleExtras(env, scope, sel.threads);
        pickable = people.pickable;
        inputs = {
          of: "diagram",
          subject: diagramText(d, { sections, showTechnology: lens.showTechnology, showDescriptions: lens.showDescriptions }, src.workspace),
          lens: { name: lens.name, sections },
          extras: withAttached(env, withExtra({ ...x, ...people.extras }, flowLeftOut(d)), scope.noteIds, d.key, local),
        };
      } else if (sel.element) {
        const idx = buildIndex(src.workspace);
        if (!idx.elements.has(sel.element)) throw new NotFound(`No element ${sel.element}`);
        const s = elementSummary(idx, sel.element);
        const x = extrasFor(env, {
          ...base,
          ids: [sel.element],
          fieldsOf: [sel.element],
          codePaths: s.codePaths,
          terms: termsOf(src, [sel.element]),
          code: true,
          facts: true,
          codeRoom,
          codeShare,
          found,
        });
        look = { in: s.codePaths, texts: [[s.name, sel.element, s.description, s.technology].join(" ")] };
        const people = peopleExtras(env, { noteIds: [sel.element], stickyOn: [sel.element], threadIds: [sel.element] }, sel.threads);
        pickable = people.pickable;
        inputs = {
          of: "object",
          subject: objectText(src.workspace, src.sidecar, sel.element, sections),
          lens: { name: lens.name, sections },
          ids: [sel.element],
          extras: withAttached(env, { ...x, ...people.extras, ...digestExtras }, [sel.element], undefined, local),
        };
      } else {
        const id = sel.relationship!;
        const subject = relationshipText(src, id, sections);
        const r = relationshipSummary(buildIndex(src.workspace).relationships.get(id)!);
        const ends = [r.sourceId, r.destinationId].filter((e) => buildIndex(src.workspace).elements.has(e));
        const codePaths = [...r.codePaths, ...(r.codeFrom ? [r.codeFrom] : []), ...(r.codeTo ? [r.codeTo] : [])];
        const x = extrasFor(env, {
          ...base,
          ids: [id],
          fieldsOf: [id],
          codePaths,
          terms: termsOf(src, [id]),
          code: true,
          codeRoom,
          codeShare,
          found,
          facts: false,
        });
        look = { in: codePaths, texts: [[r.description, r.technology, ...ends.map((e) => nameOf(src, e))].join(" ")] };
        const people = peopleExtras(env, { noteIds: [id, ...ends], stickyOn: [id], threadIds: [id] }, sel.threads);
        pickable = people.pickable;
        inputs = {
          of: "relationship",
          subject,
          ends: ends.map((e) => objectText(src.workspace, src.sidecar, e, sections)),
          lens: { name: lens.name, sections },
          ids: [id],
          extras: withAttached(env, { ...x, ...people.extras }, [id, ...ends], undefined, local),
        };
      }
      const narrow = sel.diagram ? {} : { narrow: narrowExplain(src, (sel.element ?? sel.relationship)!) };
      return done({
        task,
        inputs,
        context: { ...viewContext(), ...narrow },
        effect,
        scope: { diagram, lens: lensScope },
        pickableThreads: pickable,
        ...(look ? { look } : {}),
        ...localFields(env, local),
      });
    }
    case "propose-key-code": {
      for (const k of ["diagram", "relationship"] as const) if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "propose-key-code": say which element with "element".`);
      if (!sel.element) throw new ModelError('Say which element to propose key code for ("element": its ID).');
      const idx = buildIndex(src.workspace);
      if (!idx.elements.has(sel.element)) throw new ModelError(`There is no element "${sel.element}" in this version of the model.`);
      const s = elementSummary(idx, sel.element);
      if (!s.codePaths.length) throw new ModelError(`"${s.name}" has no code paths, so there is no code to propose from: map its code first.`);
      if (!env.view.code.hasRoot) throw new ModelError(env.view.code.off ?? `There is no code to read in ${env.view.code.label}: this version of the model has no code folder.`);
      // The code is the whole of this task: when dp cannot tell which files are closed (the import intake or ignore list
      // cannot be read), it is refused before anything is built, rather than sending a prompt with no code.
      const gate = searchGate(env);
      if ("problem" in gate) throw new ModelError(`Key code cannot be proposed now: ${gate.problem}`);
      // The pinned files first, then dp's hints: the code excerpts rank them before the rest, and the block says what they are.
      const { hints, cut } = keyCodeHints(env.view.code, gate, { name: s.name, codePaths: s.codePaths, keyCode: s.keyCode });
      const x = extrasFor(env, {
        ids: [sel.element],
        fieldsOf: [sel.element],
        codePaths: s.codePaths,
        firstFiles: [...new Set([...s.keyCode.map((k) => k.path), ...hints.map((h) => h.path)])],
        codeRoom,
        terms: [],
        sections: SECTIONS,
        lensName: null,
        code: true,
        facts: false,
        docs: false,
      });
      const inputs: ProposeKeyCodeInput = {
        subject: objectText(src.workspace, src.sidecar, sel.element, SECTIONS),
        ids: [sel.element],
        keyCodeBlock: keyCodeBlockText(s.keyCode, hints, cut),
        extras: x,
      };
      return done({ task, inputs, context: { ...viewContext(), narrow: narrowElement(src, sel.element) }, effect, scope: noScope });
    }
    case "digest-summary": {
      needWhole(env);
      for (const k of ["diagram", "relationship", "refs", "text", "lens"] as const)
        if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "digest-summary": say which part with "element".`);
      if (sel.element === undefined) throw new ModelError(WHICH_PART);
      if (sel.sendAsIs !== undefined) throw new ModelError(NO_SUMMARY_AS_IS);
      if (env.view.ref !== "main") throw new ModelError(SUMMARY_OF_MAIN);
      if (digests?.parts[0]?.id !== sel.element) throw new ModelError(opts.digests?.why ?? NO_DIGEST_TO_READ);
      const idx = buildIndex(src.workspace);
      // The digest of a container is of the code of the parts inside too, which often is all the code it has.
      const code = codeOf(idx, { elements: [sel.element, ...idx.descendants(sel.element)], lines: [] });
      // Only the files it was made from: a summary can end in the project's files, and what git ignores is in no digest.
      const madeFrom = opts.digests?.parts.get(sel.element)?.whole?.code;
      const files = { ...code.files, skip: (rel: string) => !madeFrom?.has(rel) };
      const x = extrasFor(env, { ids: [], ...code, files, codeRoom, terms: [], sections: SECTIONS, lensName: null, code: true, facts: false, docs: false });
      const inputs: DigestSummaryInput = { subject: objectText(src.workspace, src.sidecar, sel.element, SECTIONS), ids: [sel.element], extras: { ...x, ...digestExtras } };
      return done({ task, inputs, context: { ...viewContext(), narrow: narrowElement(src, sel.element) }, effect, scope: noScope });
    }
    case "resolve-imports": {
      for (const k of ["diagram", "relationship"] as const) if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "resolve-imports": say which element with "element".`);
      if (!sel.element) throw new ModelError('Say which element\'s imports to ask about ("element": its ID).');
      const idx = buildIndex(src.workspace);
      if (!idx.elements.has(sel.element)) throw new ModelError(`There is no element "${sel.element}" in this version of the model.`);
      const s = elementSummary(idx, sel.element);
      if (!s.codePaths.length) throw new ModelError(`"${s.name}" has no code paths, so there are no imports to ask about: map its code first.`);
      if (!env.view.code.hasRoot) throw new ModelError(env.view.code.off ?? `There is no code to read in ${env.view.code.label}: this version of the model has no code folder.`);
      // Without the gate dp cannot tell which files are closed, so nothing is read.
      const gate = searchGate(env);
      if ("problem" in gate) throw new ModelError(`Unclear imports cannot be asked about now: ${gate.problem}`);
      const all = ambiguousImports(env.view.code, gate, s.codePaths);
      if (!all.length) throw new ModelError(`No import in the code of "${s.name}" matches several files, so there is nothing to ask.`);
      const imports = all.slice(0, AMBIGUOUS_MAX);
      const files = importFiles(imports);
      const x = extrasFor(env, {
        ids: [sel.element],
        fieldsOf: [sel.element],
        codePaths: files,
        firstFiles: files,
        codeRoom,
        terms: [],
        sections: SECTIONS,
        lensName: null,
        code: true,
        facts: false,
        docs: false,
        excerpts: (budget) => importExcerptOptions(imports, budget),
      });
      const inputs: ResolveImportsInput = { subject: objectText(src.workspace, src.sidecar, sel.element, SECTIONS), ids: [sel.element], imports, more: all.length - imports.length, extras: x };
      return done({ task, inputs, context: { ...viewContext(), narrow: narrowElement(src, sel.element) }, effect, scope: noScope });
    }
    case "challenge": {
      if (!sel.diagram) throw new ModelError('Say which diagram to challenge ("diagram": its key).');
      const d = diagramFor(env, sel.diagram);
      const ids = diagramIds(d);
      const x = extrasFor(env, {
        ids,
        codePaths: [],
        terms: termsOf(src, elementsOf(src, ids)),
        sections: SECTIONS,
        lensName: null,
        code: false,
        facts: false,
        docs: true,
        ...(sel.docs ? { selectedDocs: sel.docs } : {}),
      });
      const scope = diagramPeople(d);
      const people = peopleExtras(env, scope, sel.threads);
      const local: LocalState = sel.localFile !== undefined ? { want: sel.localFile } : {};
      const inputs: ChallengeInput = {
        subject: diagramText(d, { sections: SECTIONS }, src.workspace),
        lints: challengeLints(env, d),
        extras: withAttached(env, withExtra({ ...x, ...people.extras }, flowLeftOut(d)), scope.noteIds, d.key, local),
      };
      return done({ task, inputs, context: viewContext(), effect, scope: { diagram: { key: d.key, title: d.title }, lens: null }, pickableThreads: people.pickable, ...localFields(env, local) });
    }
    case "decision-from-draft":
    case "draft-summary": {
      const id = draftOf(env);
      const inputs = draftChanges(env, id);
      if (sel.task === "draft-summary") {
        const ids = [...inputs.changes.elements, ...inputs.changes.relationships].map((c) => c.id);
        const x = extrasFor(env, { ids, codePaths: [], terms: [], sections: SECTIONS, lensName: null, code: false, facts: false, docs: false });
        // The changes block already says what changed; only the decisions are added (no field list per object).
        inputs.extras = { ...(x.decisions ? { decisions: x.decisions } : {}), leftOut: [] };
      }
      return done({ task, inputs, context: viewContext(draftSides(env, id).base), effect, draftId: id, scope: noScope });
    }
    case "help": {
      const question = (sel.text ?? "").trim();
      if (!question) throw new ModelError('Type a question ("text").');
      if (question.length > BMO_ASK_LIMITS.questionChars) throw new ModelError(`The question has ${question.length} characters; at most ${BMO_ASK_LIMITS.questionChars}. Shorten it or ask in parts.`);
      for (const k of ["level", "container", "diagram", "element", "relationship", "lens", "refs", "history", "docs", "threads", "localFile"] as const) {
        if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "help": send only the question ("text").`);
      }
      const hits = searchHelp(opts.helpCorpus ?? loadCorpus(), question, HELP_SECTIONS);
      const inputs: HelpInput = { question, sections: hits.map((h) => ({ id: h.section.id, heading: h.section.heading, text: h.section.text })) };
      return done({ task, inputs, context: env.sight ? viewContext() : mainContext(), effect, scope: noScope });
    }
    case "antipattern-review":
    case "check-decisions":
    case "propose-ratings": {
      const { narrow, diagram, ...review } = planReview(env, sel, sel.task, { codeRoom, codeShare, found, limits: sizes.limits });
      const base = sel.changes ? draftSides(env, draftOf(env)).base : undefined;
      return done({ task, context: { ...viewContext(base), narrow }, effect, scope: { diagram, lens: null }, ...review });
    }
    case "talk": {
      const { narrow, ...round } = planTalkRound(env, sel, { codeRoom, codeShare, found }, digestExtras);
      return done({ task, context: { ...viewContext(), narrow }, effect, scope: noScope, ...round, ...(sel.conversation ? { conversation: sel.conversation } : {}) });
    }
    case "ask":
      return planAsk(env, sel, {
        ...(passBudgetTokens === undefined ? {} : { passBudgetTokens }),
        ...sizes,
        fixedPrompt: !!opts.fixedPrompt,
        variant,
        redaction,
        measure: !!opts.measure,
        ...(found ? { found } : {}),
        ...(opts.digests ? { digests: opts.digests } : {}),
      });
  }
}

// ------------------------------------------------------------------ an observed call (Wave 29)

/** The part of the room beside what always goes in that one piece of a call takes: the rest is for decisions, notes, code and docs. */
const PIECE_SHARE = 0.8;
/** Tokens of dp's own lines around a piece, and of its line about each other piece. */
const PIECE_FRAME = 120;
const PIECE_LINE = 32;
/** The least tokens of a call that a piece is made for. */
const PIECE_LEAST = 100;

/** The call in as few pieces as `free` tokens for each allow, or null: it takes too many. The same call and room give the same pieces. */
function piecesOf(call: ObservedCall, free: number): CallPiece[] | null {
  for (let n = 2; n <= BMO_CALL_PIECES_MAX; n++) {
    const room = Math.floor(PIECE_SHARE * free) - PIECE_FRAME - n * PIECE_LINE;
    if (room < PIECE_LEAST) return null;
    const cut = cutCall(call, room * 4);
    if (cut && cut.length <= n) return cut.length > 1 ? cut : null;
  }
  return null;
}

/** What to do when a prompt about a call is too large, by what is possible (`TaskContext.narrow`). */
function narrowCall({ pieces, withoutBodies }: Pick<CallPlan, "pieces" | "withoutBodies">): string {
  if (pieces !== null) return withoutBodies ? "Leave its bodies out, or ask about it one piece at a time." : "Ask about it one piece at a time.";
  return withoutBodies ? "Leave its bodies out." : "Send a smaller call instead.";
}

/**
 * The prompt about an observed call: its relationship with both ends, as `explain` does for a relationship, and the call. Nothing is searched
 * for it (it has no `look`), because words of a call are no words to look for in files. The whole call always goes in or the prompt is too
 * large: it is never cut unasked. `tooLarge`: the call does not fit even with nothing beside it.
 */
function planCall(
  env: BmoEnv,
  sel: Selectors,
  id: string,
  opts: PlanOptions,
  context: TaskContext,
  code: { codeRoom: number | undefined; codeShare: number | undefined },
): Pick<Planned, "inputs" | "scope"> & { call: CallPlan; narrow: string; tooLarge: boolean } {
  if (!env.calls) throw new ModelError(CALL_NOT_HERE);
  needWhole(env);
  if (env.view.ref !== "main") throw new ModelError(CALL_MAIN_ONLY);
  // Read before (`PlanOptions.call`), or as the run log has it now.
  const from = opts.call ?? env.calls(id);
  if (!from) throw new NotFound(CALL_GONE);
  const src = env.view.src;
  const rel = "shown" in from ? from.shown.relationshipId : from.relationshipId;
  const idx = buildIndex(src.workspace);
  const line = idx.relationships.get(rel);
  if (!line) throw new ModelError(CALL_LINE_GONE);
  const lens = lensOf(src, ARCHITECT.id);
  const sections = lens.visibleSections;
  const r = relationshipSummary(line);
  const ends = [r.sourceId, r.destinationId].filter((e) => idx.elements.has(e));
  const x = extrasFor(env, {
    ids: [rel],
    fieldsOf: [rel],
    codePaths: [...r.codePaths, ...(r.codeFrom ? [r.codeFrom] : []), ...(r.codeTo ? [r.codeTo] : [])],
    terms: termsOf(src, [rel]),
    sections,
    lensName: lens.name,
    code: true,
    facts: false,
    docs: true,
    ...code,
  });
  const { extras } = peopleExtras(env, { noteIds: [rel, ...ends], stickyOn: [rel], threadIds: [rel] });
  const about: ExplainInput = {
    subject: relationshipText(src, rel, sections, idx),
    ends: ends.map((e) => objectText(src.workspace, src.sidecar, e, sections)),
    lens: { name: lens.name, sections },
    ids: [rel],
    extras: withAttached(env, { ...x, ...extras }, [rel, ...ends]),
  };
  const { tooLarge, ...call } =
    "shown" in from ? { ...from, tooLarge: from.notBuiltTokens !== undefined } : callPlan(from, sel.callPart ?? null, about, context, opts.fixedPrompt ? undefined : context.maxInputTokens);
  return { inputs: { ...about, call: call.shown }, scope: { diagram: null, lens: { id: lens.id, name: lens.name } }, call, narrow: narrowCall(call), tooLarge };
}

/** What of a call a prompt holds and, when all of it is too large for `limit` tokens, how else it can be asked about. StalePreview: a piece of another cut. */
function callPlan(seen: CallSeen, part: BmoCallPart | null, about: ExplainInput, context: TaskContext, limit: number | undefined): CallPlan & { tooLarge: boolean } {
  const tooLong = tooLongToBuild(seen, context.maxInputTokens);
  const call = observedCall(seen, tooLong === null);
  /** The estimate with nothing beside what always goes in. */
  const least = (shown: CallShown): number => buildWithRedaction(context.redaction, () => getTask("explain").build({ ...about, call: shown }, { ...context, packTokens: 0 })).estTokens;
  const over = (shown: CallShown): boolean => limit !== undefined && (Buffer.byteLength(callText(shown), "utf-8") / 4 > limit || least(shown) > limit);
  const whole = shownOf(call, null);
  const wholeOver = tooLong !== null || over(whole);
  const cut = wholeOver && tooLong === null && limit !== undefined ? piecesOf(call, limit - least({ id: call.id, relationshipId: call.relationshipId, part: null, facts: call.facts })) : null;
  const name = cut && cutName(call, cut);
  if (typeof part === "object" && part !== null && (cut?.length !== part.of || (part.cut !== undefined && part.cut !== name))) throw new StalePreview(STALE_PIECES);
  const shown = part === null ? whole : shownOf(call, part, part === "no-bodies" ? undefined : (cut ?? undefined));
  const tooLarge = part === null ? wholeOver : over(shown);
  const withoutBodies = tooLarge && part !== "no-bodies" && !over(shownOf(call, "no-bodies"));
  return { shown, pieces: cut?.length ?? null, cut: name, withoutBodies, tooLarge, ...(part === null && tooLong !== null ? { notBuiltTokens: tooLong } : {}) };
}

// ------------------------------------------------------------------ the digests of the code (Wave 22)

/** The lines at each element, and the place of each element in the model: worked out once for all parts of a question. */
interface LinesAt {
  at: ReadonlyMap<string, readonly Relationship[]>;
  order: ReadonlyMap<string, number>;
}
function linesAt(idx: Index): LinesAt {
  const at = new Map<string, Relationship[]>();
  for (const r of idx.relationships.values())
    for (const end of new Set([r.sourceId, r.destinationId])) {
      const had = at.get(end);
      if (had) had.push(r);
      else at.set(end, [r]);
    }
  return { at, order: new Map([...idx.elements.keys()].map((id, n) => [id, n])) };
}

/** The parts beside some objects, best first: what they belong to, what a question split them from, and what their lines go to. */
export function partsBeside(idx: Index, subjects: readonly string[], others: readonly string[] = [], { at, order }: LinesAt = linesAt(idx)): string[] {
  const own = new Set(subjects);
  const out = new Set<string>();
  const add = (id: string | null | undefined): void => {
    if (id && !own.has(id)) out.add(id);
  };
  for (const id of subjects) {
    const r = idx.relationships.get(id);
    const kind = idx.elements.has(id) ? idx.kindOf(id) : null;
    if (r) [r.sourceId, r.destinationId].forEach(add);
    else if (kind === "component") add(idx.parentOf(id));
    // A system has no digest itself: its containers say what it is made of.
    else if (kind === "softwareSystem") idx.childrenOf(id).forEach(add);
  }
  others.forEach(add);
  const lines = new Map<string, number>();
  for (const id of subjects) {
    if (!idx.elements.has(id)) continue;
    const inside = new Set([id, ...idx.descendants(id)]);
    const asItIs = idx.kindOf(id) === "component";
    // A line that crosses its edge has one end inside, so it is met once.
    for (const r of [...inside].flatMap((x) => at.get(x) ?? [])) {
      if (inside.has(r.sourceId) === inside.has(r.destinationId)) continue;
      const end = inside.has(r.sourceId) ? r.destinationId : r.sourceId;
      const other = !asItIs && idx.elements.has(end) && idx.kindOf(end) === "component" ? idx.parentOf(end)! : end;
      lines.set(other, (lines.get(other) ?? 0) + 1);
    }
  }
  for (const [id] of [...lines].sort(([a, m], [b, n]) => n - m || (order.get(a) ?? 0) - (order.get(b) ?? 0))) add(id);
  return [...out];
}

/**
 * Which digests a request wants in its prompt (`loadDigests`), or null: none. `split`: what all parts of the question want together. What is wrong
 * with the request is said by its plan, not here.
 */
export function digestLookOf(env: BmoEnv, sel: Selectors, split = false): DigestLook | null {
  if (env.sight || env.view.ref.startsWith("ref:")) return null;
  try {
    return digestLookIn(env, sel, split);
  } catch (e) {
    if (e instanceof ModelError || e instanceof NotFound) return null;
    throw e;
  }
}

function digestLookIn(env: BmoEnv, sel: Selectors, split: boolean): DigestLook | null {
  if (sel.task === "digest-summary") return sel.element === undefined ? null : { own: [sel.element], near: buildIndex(env.view.src.workspace).childrenOf(sel.element), map: false, whole: true };
  if (sel.task === "talk") return sel.element === undefined ? null : { own: [sel.element], near: partsBeside(buildIndex(env.view.src.workspace), [sel.element]), map: false };
  if (sel.task === "explain" ? sel.element === undefined : sel.task !== "ask" || sel.combine) return null;
  const { src } = env.view;
  // They tell of the code, so they follow the lens as the code itself does.
  const lens = sel.lens || sel.task === "explain" ? lensOf(src, sel.lens) : ARCHITECT;
  if (!lens.visibleSections.includes("code")) return null;
  const idx = buildIndex(src.workspace);
  if (sel.task === "explain") return { own: [sel.element!], near: partsBeside(idx, [sel.element!]), map: false };
  const { part } = sel;
  const refs = sel.refs ?? [];
  if (refs.length) {
    const [one] = refs;
    const all = split && refs.length === 1 && idx.elements.has(one!) ? [one!, ...idx.childrenOf(one!)] : refs;
    const own = part ? [...(part.rest ? refs : []), ...part.ids] : all;
    const lines = linesAt(idx);
    return { own, near: split ? [...new Set(own.flatMap((id) => partsBeside(idx, [id], [], lines)))] : partsBeside(idx, own, part?.others, lines), map: false };
  }
  const boxes = (sel.diagram ? diagramFor(env, sel.diagram).nodes : []).filter((n) => !n.ghost);
  const near = part ? [...part.ids, ...part.others] : [...boxes.filter((n) => n.inScope), ...boxes.filter((n) => !n.inScope)].map((n) => n.id);
  // Of a question that is split the map goes with its first part, as what a search found does.
  return { own: [], near, map: !part || part.index === 1 };
}

/** The template of a request, and the digests its prompt gets. With none, the template is the one it would be with none on disk. */
function digestsIn(
  env: BmoEnv,
  sel: Selectors,
  read: Digests | null | undefined,
  variant: Variant,
  sizes: Sizes,
): { template: Template<never>; digests?: KeptDigests; digestExtras: Pick<PackExtras, "digests" | "digestsHead"> } {
  const plain = templateFor(sel.task, sel.task === "talk" ? { kind: talkKindOf(env, sel) } : sel);
  const look = read ? digestLookOf(env, sel) : null;
  if (!read || !look || !stillOpen(env, read)) return { template: plain, digestExtras: {} };
  const template = withDigests(plain);
  const room = packBudget(template.system(variant), sizes);
  const made = digestItems(read, look, room === null ? null : Math.floor(template.shares.digests! * room), env.view.ref !== "main");
  return made ? { template, digests: made.kept, digestExtras: { digests: made.items, digestsHead: made.head } } : { template: plain, digestExtras: {} };
}

/**
 * Every import of the code under `codePaths` that matches several files, in file and line order; a file the gate closes is
 * not read and is no candidate. The source is listed once, for the importing files and for what their imports may match.
 */
function ambiguousImports(code: CodeSource, gate: CodeGate, codePaths: string[]): AmbiguousImport[] {
  return withRealpathMemo(() => {
    const files = filesOf(code);
    // A code path that names a file counts as it is, also where the listing leaves it out (a folder such as vendor/).
    const named = codePaths.map(cleanRel).filter((p): p is string => !!p && code.kind(p) === "file");
    const importers = [...new Set([...named, ...files.filter((f) => pathsCover(codePaths, f))])].sort();
    return new ImportReader(code, { files, allows: (rel) => gate.allows(rel) }).scan(importers).ambiguous;
  });
}

/**
 * One referenced element as text: `objectText`, the chain of its parents, and (for a system or container) the
 * relationships of what it contains with objects outside it, since those are often where its connections are recorded.
 * `alone`: without those: what it contains is in the other parts of a split question (Wave 33).
 */
function askElementText(src: ModelSource, id: string, sections: readonly string[], alone = false): string {
  const idx = buildIndex(src.workspace);
  const chain = parentChain(src.workspace, id);
  const out = [objectText(src.workspace, src.sidecar, id, sections).trimEnd()];
  if (chain) out.push(`Parents (outermost first): ${chain}`);
  if (alone) return out.join("\n") + "\n";
  const inside = new Set(idx.descendants(id));
  const name = (e: string) => JSON.stringify(idx.elements.get(e)?.name ?? e);
  const lines: string[] = [];
  for (const r of idx.relationships.values()) {
    const fromInside = inside.has(r.sourceId);
    if (fromInside === inside.has(r.destinationId)) continue;
    const part = fromInside ? r.sourceId : r.destinationId;
    const other = fromInside ? r.destinationId : r.sourceId;
    if (other === id) continue;
    lines.push(`- ${r.id} ${name(part)} ${fromInside ? "->" : "<-"} ${other} ${name(other)} ${JSON.stringify(r.description || "")}`);
  }
  if (lines.length) {
    out.push("Relationships of what it contains with objects outside it:", ...lines.slice(0, MAX_PART_RELATIONSHIPS));
    if (lines.length > MAX_PART_RELATIONSHIPS) out.push(`- (and ${lines.length - MAX_PART_RELATIONSHIPS} more)`);
  }
  return out.join("\n") + "\n";
}

/** One referenced relationship as text: `relationshipText`, and where each end sits. */
function askRelationshipText(src: ModelSource, id: string, sections: readonly string[]): string {
  const idx = buildIndex(src.workspace);
  const r = idx.relationships.get(id)!;
  const end = (label: string, e: string) => {
    const chain = parentChain(src.workspace, e);
    const el = idx.elements.get(e);
    return `${label}: ${el ? `${idx.kindOf(e)} ${e} ${JSON.stringify(el.name)}` : e}${chain ? ` inside ${chain}` : ""}`;
  };
  return relationshipText(src, id, sections) + `${end("Source", r.sourceId)}\n${end("Destination", r.destinationId)}\n`;
}

// ------------------------------------------------------------------ the reviews (Wave 11)

type ReviewTaskId = "antipattern-review" | "check-decisions" | "propose-ratings";

const ONE_PART = 'exactly one of "element" (a software system, a container or a component), "diagram", "refs" (selected boxes and lines) or "changes" (what the draft shown changes)';
const PART_BY_PART = "The whole model is looked at one part at a time, for example one diagram after the other.";
/** Tokens of the reply that one result of a review takes, with its reasons. */
const REPLY_RESULT = 150;
const NOT_READ: LeftOut = { what: "attached files and Markdown documents", reason: "not carried yet: a review does not read them" };

/** What a request about one part of the design is made of: the part, its text, and the details of what is in it. */
interface ReviewPart {
  scope: ReviewScope;
  subject: PackItem[];
  objects: PackItem[];
  /** The people's texts of a diagram; any other part: of everything in it. */
  people?: PeopleScope;
  leftOut?: LeftOut[];
  diagram?: Planned["scope"]["diagram"];
}

/** An element of a review: a person is none, whose panel has no containers, no decisions to follow and no stars. */
function reviewElement(idx: Index, id: string): string {
  if (!idx.elements.has(id)) throw new ModelError(`There is no element "${id}" in this version of the model.`);
  if (idx.kindOf(id) === "person") throw new ModelError(`"${idx.el(id).name}" is a person: choose a software system, a container or a component.`);
  return id;
}

const lineItem = (src: ModelSource, idx: Index, id: string): PackItem => modelItem(`object:${id}`, `the details of the line ${id}`, relationshipText(src, id, SECTIONS, idx), [id]);

/** The text of an element that has no owner of its own, with whose it counts as: without that line nothing tells "nobody" from "not told". */
function withOwner(idx: Index, id: string, text: string): string {
  const owner = elementSummary(idx, id).owner.trim() ? "" : ownerWords(idx, id);
  return owner ? `${text.trimEnd()}\nOwner: ${owner}\n` : text;
}

/** The part of the design a review is about, from its selectors: exactly one. */
function reviewPart(env: BmoEnv, sel: Selectors, sections: readonly string[]): ReviewPart {
  const src = env.view.src;
  const { workspace: ws, sidecar: sc } = src;
  const idx = buildIndex(ws);
  const given = [sel.element, sel.diagram, sel.refs, sel.changes].filter((x) => x !== undefined).length;
  if (given !== 1) throw new ModelError(`${given ? "Choose one part of the design" : "Say which part of the design to look at"}: ${ONE_PART}. ${PART_BY_PART}`);

  const owned = (id: string, text: string): string => withOwner(idx, id, text);
  const whole = (id: string): PackItem => modelItem(`object:${id}`, `the details of ${id}`, owned(id, objectText(ws, sc, id, SECTIONS)), [id]);
  const details = (id: string): PackItem[] => {
    const text = objectText(ws, sc, id, SECTIONS, "details");
    return text ? [modelItem(`object:${id}`, `the details of ${id}`, text, [id])] : [];
  };
  const line = (id: string): PackItem => lineItem(src, idx, id);
  /** Lines that have more to say than their text beside the boxes does. */
  const lineDetails = (ids: readonly string[]): PackItem[] =>
    ids
      .filter((id) => {
        const r = relationshipSummary(idx.rel(id));
        return r.stages.length || r.endpoints.length || r.format || r.kind;
      })
      .map(line);

  const ofElement = (scope: ReviewScope, id: string): ReviewPart => {
    const [, ...inside] = scope.elements;
    const text = inside.length ? `${owned(id, objectText(ws, sc, id, sections, "fields"))}\n${modelText(ws, sc, { root: id, access: true })}` : owned(id, askElementText(src, id, sections));
    // The text of an element with nothing inside it lists its lines without their technology.
    return { scope, subject: [modelItem("subject", "the subject", text, [id])], objects: [...inside.flatMap(details), ...(inside.length ? lineDetails(scope.lines) : scope.lines.map(line))] };
  };
  const ofRefs = (scope: ReviewScope, refs: readonly string[]): ReviewPart => {
    const mine = new Set(refs);
    const ends = refs.flatMap((id) => {
      const r = idx.relationships.get(id);
      return r ? [r.sourceId, r.destinationId] : [];
    });
    return {
      scope,
      subject: refs.map((id) => modelItem(`subject:${id}`, `the selected ${id}`, idx.elements.has(id) ? owned(id, askElementText(src, id, SECTIONS)) : askRelationshipText(src, id, SECTIONS), [id])),
      objects: [...scope.elements, ...new Set(ends)].filter((id) => !mine.has(id) && mine.add(id)).map(whole),
    };
  };

  if (sel.element !== undefined) return ofElement(elementScope(idx, reviewElement(idx, sel.element)), sel.element);
  if (sel.refs) {
    if (!sel.refs.length) throw new ModelError(`"refs" is empty: select at least one box or line. ${PART_BY_PART}`);
    for (const id of sel.refs) if (!idx.elements.has(id) && !idx.relationships.has(id)) throw new ModelError(`There is no element or relationship "${id}" in this version of the model.`);
    return ofRefs(refsScope(idx, sel.refs), sel.refs);
  }
  if (sel.diagram !== undefined) {
    const behind = scopeBehind(idx, sel.diagram);
    if (behind) {
      const [id] = behind.check.type === "parts" ? behind.check.relationships : behind.elements;
      const part = id === undefined ? null : idx.elements.has(id) ? ofElement(behind, reviewElement(idx, id)) : ofRefs(behind, [id]);
      if (part) return { ...part, diagram: { key: sel.diagram, title: behind.shown.name } };
    }
    const d = diagramOf(src, sel.diagram, env.view.code);
    if (!d) throw new ModelError(`There is no diagram "${sel.diagram}" in this version of the model.`);
    const scope = diagramScope(idx, d);
    return {
      scope,
      subject: [modelItem("subject", "the subject", diagramText(d, { sections: ["code"], owners: true }, ws))],
      objects: [...scope.elements.flatMap(details), ...lineDetails(d.edges.filter((e) => !e.derived && !e.ghost).flatMap((e) => e.relationshipIds))],
      people: diagramPeople(d),
      leftOut: flowLeftOut(d),
      diagram: { key: d.key, title: d.title },
    };
  }
  if (!env.view.ref.startsWith("draft:")) throw new ModelError('Only a draft has "changes": open the draft first, or choose another part of the design.');
  const id = draftOf(env);
  const { base } = draftSides(env, id);
  const { changes, untold } = toldChanges(diffModels(base, src, "base"));
  const { title } = draftWords(env, id);
  if (!changes.elements.length && !changes.relationships.length)
    throw new ModelError(`The draft "${title}" changes no box and no line, so there is nothing to look at. Moved boxes, styles and fields that are never sent (such as links) do not count.`);
  const was = buildIndex(base.workspace);
  const scope = changesScope(idx, was, changes, title);
  const gone = scope.removed.flatMap((id) =>
    was.elements.has(id) || was.relationships.has(id)
      ? [
          modelItem(
            `removed:${id}`,
            `what the draft removes: ${id}`,
            `Removed by the draft. This is how it was.\n${was.elements.has(id) ? objectText(base.workspace, base.sidecar, id, SECTIONS) : relationshipText(base, id, SECTIONS)}`,
          ),
        ]
      : [],
  );
  return {
    scope,
    subject: [modelItem("subject", "the changes", changesText(changes))],
    objects: [...scope.elements.map(whole), ...scope.lines.map(line), ...gone],
    leftOut: untold
      ? [
          {
            what: `fields that ${plural(untold, "changed object")} ${untold === 1 ? "has" : "have"} and no prompt gets`,
            reason: "left out on purpose: links, addresses, details, examples, files and sensitive data",
          },
        ]
      : [],
  };
}

/** The code behind a part of the design: the paths of its elements and lines, and the files a person pinned as key code, which go first. */
function codeOf(idx: Index, scope: Pick<ReviewScope, "elements" | "lines">): { codePaths: string[]; firstFiles: string[]; files: Pick<ObjectExcerptOptions, "maxFiles"> } {
  const elements = scope.elements.map((id) => elementSummary(idx, id));
  const lines = scope.lines.map((id) => relationshipSummary(idx.rel(id)));
  return {
    codePaths: [...new Set([...elements.flatMap((e) => e.codePaths), ...lines.flatMap((r) => [...r.codePaths, r.codeFrom, r.codeTo])])].filter(Boolean),
    firstFiles: [...new Set(elements.flatMap((e) => e.keyCode.map((k) => k.path)))],
    files: { maxFiles: askFiles(elements.filter((e) => e.codePaths.length).length) },
  };
}

/** What a review asks about: the entries of the `to-check` block, and for each what its row says. */
type Asked = Omit<AskedEntry, "dp"> & { item: PackItem; leftOut: LeftOut[] };

/** The problems of an antipattern-review, each known: a problem of dp's own list, or a reference note. */
function askedProblems(sel: Selectors, notes: ReadonlyMap<string, ReferenceEntry>): Asked[] {
  if (!sel.entries?.length) throw new ModelError('Choose at least one problem to look for ("entries").');
  let n = 0;
  return sel.entries.map((entry): Asked => {
    const id = entry.slice(entry.indexOf(":") + 1);
    if (entry.startsWith("list:")) {
      const row = listRows().find((r) => r.from.id === id);
      const item = listEntry(id);
      if (!row || !item)
        throw new ModelError(
          `dp's list has no problem "${id}". It has: ${listRows()
            .map((r) => r.from.id)
            .join(", ")}.`,
        );
      return { from: { type: "list", id }, key: entry, text: row.text, title: row.text, item, leftOut: [] };
    }
    const note = notes.get(id);
    if (!note) throw new ModelError(`There is no reference note "${id}" in the library of this project.`);
    const key = noteKey(++n);
    return { from: { type: "note", id }, key, text: noteRow(note).text, title: note.title, ...noteEntry(note, key) };
  });
}

/** The decisions of a check-decisions: those that were chosen, else all accepted ones this part has to follow. */
function askedDecisions(sel: Selectors, src: ModelSource, idx: Index, scope: ReviewScope): { asked: Asked[]; of: ReadonlyMap<string, Decision> } {
  const max = BMO_REVIEW_LIMITS.asked;
  const byId = new Map<string, Decision>();
  if (sel.decisions) {
    for (const id of sel.decisions) {
      const same = src.decisions.filter((d) => d.id === id);
      const d = same.find((x) => !x.error && x.status === "accepted");
      if (!same.length) throw new ModelError(`There is no decision ${id} in this version of the model.`);
      if (!d) throw new ModelError(`Decision ${id} is not accepted, so nothing has to follow it yet. Choose accepted decisions only.`);
      byId.set(id, d);
    }
  } else {
    const found = decisionsFor(src.decisions, idx, scope);
    if (!found.length) throw new ModelError("No accepted decision is about this part of the design or about the whole model, so there is nothing to check.");
    for (const d of found) if (!byId.has(d.id)) byId.set(d.id, d);
    if (byId.size > max)
      throw new ModelError(
        `${byId.size} accepted decisions are about this part of the design or about the whole model, and one request asks about at most ${max}. Choose which ones ("decisions"), or a smaller part.`,
      );
  }
  const asked = [...byId.values()].map((d): Asked => ({ from: { type: "decision", id: d.id }, key: d.id, text: decisionRow(d).text, title: d.title, ...decisionEntry(d) }));
  return { asked, of: byId };
}

/** The reference notes, by slug (`BmoEnv.notes`). */
function notesOf(env: BmoEnv): Map<string, ReferenceEntry> {
  const list = env.notes ? env.notes() : new ReferenceStore(referencePath(env.project.root), "project", { readOnly: true }).list();
  return new Map(list.flatMap((e) => (e.overridden ? [] : [[e.slug, e] as const])));
}

/** What to make smaller when a review does not fit. */
function narrowReview(src: ModelSource, sel: Selectors, asked: number): string {
  const inside = sel.element === undefined ? null : insideOf(src, sel.element);
  const smaller = inside ? `choose one ${inside} of it instead` : sel.element === undefined ? "choose a smaller part of the design, such as one container" : null;
  const fewer = asked > 1 ? `ask about fewer ${sel.task === "check-decisions" ? "decisions" : "problems"} at once` : null;
  const ways = [fewer, smaller].filter((x) => x !== null);
  const text = ways.length ? ways.join(", or ") : "shorten the description of the element, which always goes in whole";
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/**
 * A review of one part of the design (Wave 11, COD-18). dp's own checks run once: the rules that are on in the project, and those that
 * something asked about has as its check, also where the project has them off (as in a review by hand; a rule a person switched off
 * stays off). The run gives dp's word beside BMO's, and the open findings the prompt tells of.
 */
function planReview(
  env: BmoEnv,
  sel: Selectors,
  task: ReviewTaskId,
  { limits, ...room }: { codeRoom: number | undefined; codeShare: number | undefined; found: Found | undefined; limits: BmoRunLimits | undefined },
): Pick<Planned, "inputs" | "review" | "look"> & { narrow: string; diagram: Planned["scope"]["diagram"] } {
  for (const k of ["level", "container", "text", "relationship", "lens"] as const)
    if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "${task}"${k === "relationship" ? ': give the line with "refs"' : ""}.`);
  const src = env.view.src;
  const idx = buildIndex(src.workspace);
  const defs = src.sidecar.characteristics;
  const ratings = task === "propose-ratings";
  if (ratings) {
    if (sel.diagram !== undefined || sel.element === undefined)
      throw new ModelError('Stars are proposed for one element at a time: say which with "element" (a software system, a container or a component).');
    if (!defs.length) throw new ModelError("The project's list of characteristics is empty, so there is nothing to give stars for.");
  }
  // The stars of the element stand in the characteristics block.
  const part = reviewPart(env, sel, ratings ? SECTIONS.filter((s) => s !== "characteristics") : SECTIONS);
  const { scope } = part;

  const notes = task === "antipattern-review" ? notesOf(env) : new Map<string, ReferenceEntry>();
  const { asked, of } = task === "check-decisions" ? askedDecisions(sel, src, idx, scope) : { asked: ratings ? [] : askedProblems(sel, notes), of: new Map<string, Decision>() };
  // An answer that is cut off is lost as a whole, so it is not asked for.
  const answers = limits ? Math.max(1, Math.floor(limits.replyTokens / REPLY_RESULT)) : Infinity;
  if (limits && asked.length > answers)
    throw new ModelError(
      `The model's context window of ${limits.window.tokens.toLocaleString("en-US")} tokens leaves room for about ${plural(answers, "answer")}, and this asks about ${asked.length}. Ask about at most ${answers} at once, or use a model with a larger context window.`,
    );
  const rulesFor = (from: AskedEntry["from"]) =>
    rulesOfRow(
      from,
      (slug) => notes.get(slug),
      (id) => of.get(id),
    );

  const own = readRules(src.sidecar);
  const rules = reviewRules(own, [...RULE_IDS.filter((r) => reviewable(r) && reviewRuleState(own, r) === "on"), ...asked.flatMap((a) => rulesFor(a.from))]);
  const run = modelRun(src, { rules, noLinesExpected: env.noLinesExpected });
  const check = reviewChecker(run, scope.check);
  const dpSays = (from: AskedEntry["from"]) => {
    const d = of.get(from.id);
    const about = d ? decisionPart(idx, d) : scope.unchecked.length ? { scope: { type: "project" as const }, reasons: [] } : undefined;
    // A person can ask about any decision; one about another part has nothing here that dp could find.
    const elsewhere = d && !decisionsFor([d], idx, scope).length ? ["The decision is not about this part of the design, so dp did not check it here."] : [];
    // What is gone from the version may be hidden in another one, so it is not named to a person with a rule.
    const gone = about?.reasons.length && env.sight ? [HIDDEN_NOT_CHECKED] : (about?.reasons ?? []);
    return check(from, rulesFor(from), about && { ...about, reasons: [...gone, ...elsewhere, ...scope.unchecked] });
  };

  const list = ratings && sel.element !== undefined ? characteristicsItem(idx, sel.element, defs) : null;

  const objects = [...scope.elements, ...scope.lines];
  const code = codeOf(idx, scope);
  const { decisions: near, ...extras } = extrasFor(env, {
    ids: [...new Set([...objects, ...scope.elements.flatMap((id) => idx.ancestors(id)), ...scope.removed, ...(scope.removedFrom ?? [])])],
    fieldsOf: sel.element !== undefined ? [sel.element] : (sel.refs ?? []),
    ...code,
    ...room,
    terms: [],
    sections: SECTIONS,
    lensName: null,
    code: true,
    facts: false,
    docs: false,
  });
  // A decision that is asked about is in the block of what is asked already.
  const others = near?.filter((d) => d.id === undefined || !of.has(d.id));
  const people = peopleExtras(env, part.people ?? { noteIds: objects, stickyOn: objects, threadIds: objects, ...(scope.diagram ? { diagram: scope.diagram } : {}) });
  const unheard: LeftOut[] = people.pickable.length
    ? [
        {
          what: `${plural(people.pickable.length, "comment thread")} by people who may not edit the model`,
          reason: "left out on purpose: a review takes the comments of people who may change the model",
        },
      ]
    : [];
  const material: ReviewMaterial = {
    subject: part.subject,
    objects: part.objects,
    findings: findingItems(run, scope),
    coupling: couplingItems(idx, measureModel(idx), scope),
    extras: {
      ...withExtra(extras, [...asked.flatMap((a) => a.leftOut), ...(list?.leftOut ?? []), ...(part.leftOut ?? []), ...unheard, NOT_READ]),
      ...(others?.length ? { decisions: others } : {}),
      ...people.extras,
    },
  };
  const inputs: ReviewInput | RatingsInput =
    list && sel.element !== undefined
      ? { ...material, element: sel.element, characteristics: list.item, names: defs.map((d) => d.name) }
      : { ...material, scope: scope.shown, asked: asked.map(({ from, key, text, title }) => ({ from, key, text, title, dp: dpSays(from) })), toCheck: asked.map((a) => a.item) };
  return {
    inputs,
    review: { name: scope.shown.name, asked: ratings ? defs.length : asked.length },
    ...(task === "antipattern-review" ? { look: { in: code.codePaths, texts: asked.map((a) => a.item.text), noDocs: true } } : {}),
    narrow: narrowReview(src, sel, asked.length),
    diagram: part.diagram ?? null,
  };
}

// ------------------------------------------------------------------ a round of a talk (Wave 20)

const TALK_WHICH = 'Say which part to talk about ("element": the ID of a software system, a container or a component).';
export const NO_TALK_AS_IS = '"sendAsIs": "all" is not taken for a round of a talk: what BMO answers is stored, so dp has to know which values it was sent.';
const TALK_NOT_READ: LeftOut = { what: "attached files and Markdown documents", reason: "not carried yet: a talk does not read them" };

/** What kind of part a round is about; a system when there is none to tell, which its plan then refuses. */
function talkKindOf(env: BmoEnv, sel: Selectors): BmoTalkKind {
  const idx = buildIndex(env.view.src.workspace);
  const kind = sel.element !== undefined && idx.elements.has(sel.element) ? idx.kindOf(sel.element) : null;
  return kind === "container" || kind === "component" ? kind : "system";
}

/** A part of a round with the lines between others of which it does a step: their details, what is said about them, and what dp's checks find of them. `listed`: the text of the part has the lines themselves. */
function withStepLines(src: ModelSource, idx: Index, id: string, part: ReviewPart, listed: boolean): ReviewPart {
  const here = new Set([id, ...idx.descendants(id)]);
  const found = [...idx.relationships.values()].filter((r) => !here.has(r.sourceId) && !here.has(r.destinationId) && stepsPhrase(idx, r, id));
  if (!found.length) return part;
  const ids = found.map((r) => r.id);
  const { scope, people } = part;
  const check: CheckScope =
    scope.check.type === "parts" ? { ...scope.check, relationships: [...scope.check.relationships, ...ids] } : { type: "parts", within: [id], elements: [], relationships: ids };
  const text = asLines([
    "Lines between others, of which it does a step (ID: source -> target, what flows [technology]):",
    ...found.map((r) => `- ${relationshipLine(r, true)}${stepsPhrase(idx, r, id)}`),
  ]);
  return {
    ...part,
    scope: { ...scope, check, lines: [...scope.lines, ...ids] },
    subject: listed ? part.subject : [...part.subject, modelItem("subject:steps", "the lines of which it does a step", text)],
    objects: [...part.objects, ...ids.map((x) => lineItem(src, idx, x))],
    ...(people && { people: { ...people, noteIds: [...people.noteIds, ...ids], stickyOn: [...people.stickyOn, ...ids], threadIds: [...people.threadIds, ...ids] } }),
  };
}

/**
 * The part a round is about. A system with containers is told as its container diagram, with the fields of the system itself: what is inside a
 * container has a round of its own. Any other part is told as a review tells it, with all that is in it. A line between others of which the
 * part does a step is one of its lines, as in the plan (`linesOf`).
 */
function talkPart(env: BmoEnv, idx: Index, id: string): ReviewPart & { code: Pick<ReviewScope, "elements" | "lines"> } {
  const inside = insideOf(env.view.src, id);
  if (inside !== "container") {
    const part = withStepLines(env.view.src, idx, id, reviewPart(env, { task: "talk", element: id }, SECTIONS), inside !== null);
    const { elements, lines } = part.scope;
    // What sticks to the diagram of its components is about them too.
    const people = { noteIds: [...elements, ...lines], stickyOn: [...elements, ...lines], threadIds: [...elements, ...lines], ...(inside ? { diagram: `components-${id}` } : {}) };
    return { ...part, people, code: part.scope };
  }
  const part = withStepLines(env.view.src, idx, id, reviewPart(env, { task: "talk", diagram: `containers-${id}` }, SECTIONS), false);
  const { workspace, sidecar } = env.view.src;
  const own = modelItem("subject:self", "the fields of the system", withOwner(idx, id, objectText(workspace, sidecar, id, SECTIONS, "fields")), [id]);
  const { scope } = part;
  const people = part.people!;
  return {
    ...part,
    scope: { ...scope, elements: [...new Set([id, ...scope.elements])] },
    subject: [own, ...part.subject],
    people: { ...people, noteIds: [id, ...people.noteIds], stickyOn: [id, ...people.stickyOn], threadIds: [id, ...people.threadIds] },
    // The code of what is outside is not this system's.
    code: { elements: [id, ...idx.childrenOf(id)], lines: scope.lines },
  };
}

/** What was built from an answer is in the model by now. What made nothing there, such as a remark beside it, is in the guided import alone, and a round does not read it yet. */
const ANSWERS_NOT_READ: LeftOut = {
  what: "the answers to the questions of the guided import",
  reason: "not carried yet: what was built from them is in the model",
  block: "person-context",
};

/**
 * What people wrote in general in the guided import (Wave 15), and the files they named with it: of the project and the people and systems for
 * a system, of the containers too for a container, and of what is inside its container for a component. Data of the project, which everyone who
 * sees all of it can read, so a person with a "Cannot see" list gets none of it. `rules`: the file gate; without one dp cannot tell which files
 * are closed, and nothing of it is sent. `code`: the excerpts of this prompt, since a file that is among them whole is not sent again.
 */
function importContext(env: BmoEnv, idx: Index, id: string, rules: ReturnType<typeof fileGate>, code: readonly PackItem[]): { items: PackItem[]; leftOut: LeftOut[] } {
  const none = (reason: string) => ({ items: [], leftOut: [{ what: "what people wrote in the guided import", reason, block: "person-context" as const }] });
  if (env.sight) return { items: [], leftOut: [] };
  const { file, problem } = readInterview(env.project.root);
  if (problem) return none("not opened: dp could not read it");
  const kind = idx.kindOf(id);
  const section = kind === "component" ? `c3:${idx.parentOf(id)}` : kind === "container" ? "c2" : "c1";
  // The general texts and their files need no plan of the questions, so no scan is read.
  const said = interviewForPrompt({ problem: null, file, inputs: null, plan: null }, section);
  const answers = Object.keys(file.answers).length ? [ANSWERS_NOT_READ] : [];
  if (!said.contexts.length && !said.files.length && !said.local.length) return { items: [], leftOut: answers };
  if ("problem" in rules) return none("not opened: dp cannot tell which files are closed");
  const whole = new Set(code.flatMap((it) => (it.path && it.sent && it.text.startsWith(`### ${it.path} (${it.sent.lines} line`) ? [it.path] : [])));
  const made = personContext({ contexts: said.contexts, files: said.files.map((f) => f.code), local: said.local, gate: rules.gate, inDigest: whole });
  return { items: made.items, leftOut: [...made.leftOut, ...answers] };
}

/**
 * One round of a talk: BMO says what it sees in one part of the main model and asks the person about it. `sel.talk` is what the round is told,
 * fixed when it was opened; without it (`dp bmo run talk`) nothing was said before, and the plan's facts say how many questions there may be.
 */
function planTalkRound(
  env: BmoEnv,
  sel: Selectors,
  room: { codeRoom: number | undefined; codeShare: number | undefined; found: Found | undefined },
  digestExtras: Pick<PackExtras, "digests" | "digestsHead">,
): Pick<Planned, "inputs"> & { narrow: string } {
  for (const k of Object.keys(sel) as (keyof Selectors)[])
    if (!["task", "element", "talk", "sendAsIs", "conversation"].includes(k) && sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "talk": say which part with "element".`);
  if (env.view.ref !== "main") throw new ModelError(TALK_ONLY_MAIN);
  if (sel.element === undefined) throw new ModelError(TALK_WHICH);
  if (sel.talk && sel.sendAsIs === "all") throw new ModelError(NO_TALK_AS_IS);
  const src = env.view.src;
  const idx = buildIndex(src.workspace);
  const id = reviewElement(idx, sel.element);
  if (idx.isExternal(id)) throw new ModelError(`"${idx.el(id).name}" is outside your system: BMO goes through the systems you own.`);
  const talk = sel.talk ?? { cap: capOf(talkFacts(env).parts.find((p) => p.id === id)!), told: [], kept: [], asked: [] };

  const part = talkPart(env, idx, id);
  const { scope } = part;
  const own = readRules(src.sidecar);
  const settings = reviewRules(own, [...RULE_IDS.filter((r) => reviewable(r) && reviewRuleState(own, r) === "on")]);
  const run = modelRun(src, { rules: settings, noLinesExpected: env.noLinesExpected });
  const objects = [...scope.elements, ...scope.lines];
  const extras = extrasFor(env, {
    ids: [...new Set([...objects, ...scope.elements.flatMap((x) => idx.ancestors(x))])],
    fieldsOf: [id],
    ...codeOf(idx, part.code),
    ...room,
    terms: [],
    sections: SECTIONS,
    lensName: null,
    code: true,
    facts: false,
    docs: false,
  });
  const people = peopleExtras(env, part.people!);
  const unheard: LeftOut[] = people.pickable.length
    ? [
        {
          what: `${plural(people.pickable.length, "comment thread")} by people who may not edit the model`,
          reason: "left out on purpose: a talk takes the comments of people who may change the model",
        },
      ]
    : [];
  // BMO's stored words can name a path that was closed since, or be made from such a file; when dp cannot tell what is closed, none of them is sent.
  const rules = fileGate(env);
  const said = saidBlocks(talk, "problem" in rules ? "all" : { ...closedNow(env.view.code, rules), closes: closesNow(env.project, env.view.code) });
  const wrote = importContext(env, idx, id, rules, extras.code ?? []);
  const inputs: TalkInput = {
    subject: part.subject,
    objects: part.objects,
    findings: findingItems(run, scope),
    coupling: couplingItems(idx, measureModel(idx), scope),
    extras: { ...withExtra(extras, [...(part.leftOut ?? []), ...unheard, TALK_NOT_READ, ...wrote.leftOut, ...said.leftOut]), ...people.extras, ...digestExtras },
    kind: talkKindOf(env, sel),
    wrote: wrote.items,
    told: said.told,
    earlier: said.earlier,
    round: roundItem({ kind: talkKindOf(env, sel), name: idx.el(id).name, id }, talk),
    cap: talk.cap,
    before: [...talk.asked, ...talk.told.map((t) => t.question)],
  };
  const inside = insideOf(src, id);
  return { inputs, narrow: inside ? `Talk about one ${inside} of it instead: it can have a round of its own.` : "What the model says of this part always goes in whole: shorten its description." };
}

/** The preview's words for what a question's pack left out (the wording the chat has shown since before the packs). */
function askTrimmed(pack: ContextPack | undefined, pre: LeftOut[], codeLabel: string): string[] {
  const out: string[] = [];
  const all = pack ? pack.manifest.leftOut : pre;
  const code = all.filter((l) => l.block === "code" && !l.cut);
  const whole = code.find((l) => l.what === "code excerpts");
  if (whole?.reason.startsWith("lens:")) out.push(`No code excerpts: ${whole.reason.slice("lens: ".length)}.`);
  else if (whole?.reason.includes("intake or ignore list"))
    out.push("No code excerpts: the import intake or ignore list has problems, so dp cannot tell which files are closed. Fix them on the Import page.");
  else if (whole) out.push(`No code excerpts: there is no code to read in ${codeLabel}.`);
  const closed = code.filter((l) => l.what !== "code excerpts" && l.reason.startsWith("not opened")).length;
  const capped = code.filter((l) => l.by === "cap");
  if (closed) out.push(`${plural(closed, "file")} under the code paths ${closed === 1 ? "was" : "were"} not opened (hidden, closed by the intake, or likely to hold secrets).`);
  if (capped.length) {
    const m = /code budget of ([\d,]+) tokens/.exec(capped[0]!.reason);
    out.push(`${plural(capped.length, "file")} under the code paths did not fit in the code budget of ${m ? m[1] : "the"} tokens.`);
  }
  const over = code.filter((l) => l.by === "files");
  if (over.length) out.push(`${over.some((l) => !l.key) ? "More files" : plural(over.length, "more file")} under the code paths: one question opens only so many.`);
  const shared = (b: string) => all.filter((l) => l.block === b && l.by === "share").length;
  const turns = shared("earlier-conversation");
  if (turns) out.push(`${plural(turns, "earlier turn")} left out to stay within the size limit.`);
  const excerpts = shared("code");
  if (excerpts) out.push(`${plural(excerpts, "code excerpt")} left out to stay within the size limit.`);
  const objects = shared("objects");
  if (objects) out.push(`${plural(objects, "referenced object")} left out to stay within the size limit.`);
  // Wave 16a: the list of attached files, or the contents of one, that did not fit in the block's share.
  const attached = shared("attached-files");
  if (attached) out.push(`${attached === 1 ? "One item" : `${attached} items`} of the attached files (the list, or a file's contents) left out to stay within the size limit.`);
  return out;
}

// ------------------------------------------------------------------ what a question can be split by (Wave 33)

/** Whose code a file is, among some objects: those with the longest code path over it, so a component's folder comes before its container's. */
function codeOwners(objects: readonly { id: string; paths: readonly string[] }[]): (rel: string) => string[] {
  const roots = objects.flatMap((o) => o.paths.map((p) => ({ id: o.id, path: trimSlashes(p.replace(/\\/g, "/")) }))).filter((r) => r.path && r.path !== ".");
  return (rel) => {
    let length = 0;
    let ids: string[] = [];
    for (const r of roots) {
      if ((rel !== r.path && !rel.startsWith(`${r.path}/`)) || r.path.length < length) continue;
      if (r.path.length > length) [length, ids] = [r.path.length, []];
      if (!ids.includes(r.id)) ids.push(r.id);
    }
    return ids;
  };
}

/** A diagram that shows only some of its boxes in full, and what those are (Wave 33): boxes and the relationships of the lines kept. */
interface Narrowed {
  diagram: Diagram;
  /** Whether an object's notes and comments belong here: one of another part's box or line does not. */
  has(id: string): boolean;
  full: ReadonlySet<string>;
}

/** The boxes a diagram can be split by: the ones in its scope. */
const ownBoxes = (d: Diagram) => d.nodes.filter((n) => n.inScope && !n.ghost);

/**
 * The diagram with only the boxes `ids` and the lines that touch them. A box of another part at the other end of a line stays
 * with its name only; a box outside the scope stays in full where a line reaches it, and one that no line ties to a box in
 * scope stays in every part, so nothing the diagram shows is in no part.
 */
function narrowTo(d: Diagram, ids: readonly string[]): Narrowed {
  const units = new Set(ownBoxes(d).map((n) => n.id));
  const keep = new Set(ids);
  const touched = new Set<string>();
  const tied = new Set<string>();
  for (const e of d.edges) {
    for (const [a, b] of [
      [e.source, e.target],
      [e.target, e.source],
    ] as const) {
      if (units.has(a)) tied.add(b);
      if (keep.has(a)) touched.add(b);
    }
  }
  const full = new Set(d.nodes.filter((n) => keep.has(n.id) || (!units.has(n.id) && (touched.has(n.id) || !tied.has(n.id)))).map((n) => n.id));
  const edges = d.edges.filter((e) => keep.has(e.source) || keep.has(e.target) || (!units.has(e.source) && !units.has(e.target) && (full.has(e.source) || full.has(e.target))));
  const ends = new Set(edges.flatMap((e) => [e.source, e.target]));
  const nodes = d.nodes
    .filter((n) => full.has(n.id) || ends.has(n.id))
    .map((n) => (full.has(n.id) ? n : { ...n, description: "", technologies: [], characteristics: [], tradeoffs: [], codePaths: [], costTotal: null, filePath: undefined }));
  const all = new Set([...d.nodes.map((n) => n.id), ...d.edges.flatMap((e) => e.relationshipIds)]);
  const mine = new Set([...full, ...edges.flatMap((e) => e.relationshipIds)]);
  return { diagram: { ...d, nodes: nodes as Diagram["nodes"], edges }, has: (id) => mine.has(id) || !all.has(id), full };
}

/** The question about its objects, about the one object's children, or about the boxes of its diagram; undefined: it cannot be split. */
function askUnits(
  src: ModelSource,
  refs: readonly string[],
  d: Diagram | null,
  text: (id: string, alone: boolean) => string,
  boxes: (ids: readonly string[]) => string,
  /** What a stored part was made of: one object is left of several that were named, and it stays a named one. */
  by?: PartSelector["by"],
): Omit<AskUnits, "room" | "codeCap"> | undefined {
  const idx = buildIndex(src.workspace);
  const memo = new Map<string, number>();
  const size = (id: string, alone: boolean): number => {
    const key = `${alone}\u0000${id}`;
    const n = memo.get(key) ?? estimateTokens(text(id, alone));
    memo.set(key, n);
    return n;
  };
  if (refs.length > 1 || (by === "refs" && refs.length)) {
    const units = refs.map((id) => ({ id, name: nameOf(src, id) }));
    const known = new Set(refs);
    return { by: "refs", units, owners: (id) => (known.has(id) ? [id] : []), coreTokens: (ids) => ids.reduce((n, id) => n + size(id, false), 0) };
  }
  if (refs.length === 1) {
    const one = refs[0]!;
    const children = idx.elements.has(one) ? idx.childrenOf(one) : [];
    if (!children.length) return undefined;
    const units: Covered[] = [{ id: one, name: nameOf(src, one), alone: true }, ...children.map((id) => ({ id, name: nameOf(src, id) }))];
    const known = new Set([one, ...children]);
    return { by: "children", units, owners: (id) => (known.has(id) ? [id] : []), coreTokens: (ids) => ids.reduce((n, id) => n + size(id, id === one), 0) };
  }
  if (!d) return undefined;
  const units = ownBoxes(d).map((n) => ({ id: n.id, name: n.name }));
  if (units.length < 2) return undefined;
  const known = new Set(units.map((u) => u.id));
  const owners = new Map<string, string[]>(units.map((u) => [u.id, [u.id]]));
  for (const e of d.edges) for (const r of e.relationshipIds) owners.set(r, [...new Set([...(owners.get(r) ?? []), ...[e.source, e.target].filter((x) => known.has(x))])]);
  return { by: "boxes", units, owners: (id) => owners.get(id) ?? [], coreTokens: (ids) => estimateTokens(boxes(ids)) };
}

/** An object's name as the chat lists it: a relationship by its ends and its label. */
function nameOf(src: ModelSource, id: string): string {
  const idx = buildIndex(src.workspace);
  const el = idx.elements.get(id);
  if (el) return el.name;
  const r = idx.relationships.get(id);
  if (!r) return id;
  const s = relationshipSummary(r);
  const name = (e: string) => idx.elements.get(e)?.name ?? e;
  return `${name(s.sourceId)} → ${name(s.destinationId)}${s.description ? `: ${s.description}` : ""}`;
}

/** The objects a question names that this version of the model still has. */
export function refsLeft(env: BmoEnv, refs: readonly string[]): string[] {
  const idx = buildIndex(env.view.src.workspace);
  return refs.filter((id) => idx.elements.has(id) || idx.relationships.has(id));
}

/** One part of an import (Wave 33): what it is told and checked against, and what of the level or the list it reads. */
function planImportPart(p: PartSelector, units: ImportUnits | null, earlier: readonly EarlierPart[], model: TaskContext["model"]): { plan: ImportPartPlan; inputs: InputPart } {
  const { covers, others } = partCovers(p, units ?? undefined);
  if (!covers.length && !p.rest) throw new ModelError("Everything this part was about has left the scan or the list since, so there is nothing to ask again. Its answer still counts.");
  const plan = importPart(units!, p, covers, others, earlier, model);
  const ids = covers.map((c) => c.id);
  return { plan, inputs: plan.text ? { scope: units!.level!.scopeOf(ids, p.rest === true), text: plan.text } : { only: new Set(ids) } };
}

/** How the refusals of `partCovers` name what was split, and what changed since. */
const SPLIT_OF: Partial<Record<PartSelector["by"], { it: string; changed: string }>> = {
  candidates: { it: "level", changed: "The scan, the ignore list or the container changed since this level was split" },
  relationships: { it: "list of relationships", changed: "The model changed since these relationships were split" },
};

/**
 * What a stored part covers, checked against the question (the level, the list) as it is now. A child, a box or a candidate that is
 * gone makes the plan of turns old, and so does a new one: no part would cover it, and nobody would say so.
 */
function partCovers(p: PartSelector, u: Pick<AskUnits, "by" | "units"> | undefined): { covers: Covered[]; others: Covered[] } {
  const { it, changed } = SPLIT_OF[p.by] ?? { it: "question", changed: "The model changed since this question was split" };
  const old = (what: string) => new ModelError(`${what} ${changed}: plan the turns again.`);
  if (!u || u.by !== p.by) throw old(`This ${it} cannot be split the way it was.`);
  const byId = new Map(u.units.map((x) => [x.id, x]));
  const alone = u.units.find((x) => x.alone);
  const ids = [...(p.rest && alone ? [alone.id] : []), ...p.ids];
  const gone = ids.find((id) => !byId.has(id) || (byId.get(id)!.alone && !p.rest));
  if (gone !== undefined) throw old(`This part of the ${it} covers "${gone}", which the ${it} no longer has.`);
  const known = new Set([...ids, ...p.others]);
  const added = u.units.find((x) => !known.has(x.id));
  if (added) throw old(`No part of this ${it} covers "${added.name}", which is new.`);
  return { covers: [...new Set(ids)].map((id) => byId.get(id)!), others: p.others.filter((id) => byId.has(id) && !ids.includes(id)).map((id) => byId.get(id)!) };
}

/**
 * In a small context window one file takes at most this much of a part's room for code. Less than half, the share in one turn: with the
 * line numbers and the title two files cut to half each are over the room, so a part would hold one.
 */
export const PART_FILE_SHARE = 0.4;

const NARROW_INCLUDE = "Ask again with fewer of the items that were left out, or shorten the question.";
const NARROW_OVERVIEW = "Name the objects you mean in the question, so the overview of the whole model is not sent, or shorten the question.";
const NARROW_COMBINE = "Read the parts' answers as they are: each one stands on its own.";

/** What is inside an object, as the advice names it; null: nothing is. */
function insideOf(src: ModelSource, id: string): "container" | "component" | null {
  const idx = buildIndex(src.workspace);
  if (!idx.elements.has(id) || !idx.childrenOf(id).length) return null;
  return idx.kindOf(id) === "softwareSystem" ? "container" : "component";
}

/** What to make smaller when a question about these objects does not fit: only what helps for them. */
function narrowAsk(src: ModelSource, ids: readonly string[]): string {
  const [one, ...more] = ids;
  const inside = one !== undefined && !more.length ? insideOf(src, one) : null;
  const names = more.length ? "Name fewer objects in the question" : inside ? `Name one ${inside} of it instead` : null;
  return names ? `${names}, pick a lens that shows less, or shorten the question.` : "Pick a lens that shows less, or shorten the question.";
}

/** The same for one part of a split question. `of`: the objects the question names. */
function narrowPart(src: ModelSource, by: PartSelector["by"], covers: readonly Covered[], of: readonly string[]): string {
  if (by === "boxes") return "Name the objects you mean in the question, so the diagram is not sent, pick a lens that shows less, or shorten the question.";
  // Some of what is inside one object: naming one of those is less, unless the part is about one alone.
  const about = by === "children" && (covers.length > 1 || covers[0]?.alone) ? of : covers.map((c) => c.id);
  return narrowAsk(src, about);
}

const narrowExplain = (src: ModelSource, id: string): string => {
  const inside = insideOf(src, id);
  return inside ? `Explain one ${inside} of it instead, or pick a lens that shows less.` : "Pick a lens that shows less.";
};

/** For a task about the code of one element. */
const narrowElement = (src: ModelSource, id: string): string => {
  const inside = insideOf(src, id);
  return inside ? `Choose a smaller element, such as one ${inside} of it.` : "What the model says of the element always goes in whole: shorten its description.";
};

/**
 * What one turn of a question loses for its size, when it could be split (Wave 33), or null. "needed": it is refused as too
 * large, or an object the person named is left out. "offered": material of its objects (or boxes) is left out that a part has room
 * for. Docs, roles and earlier turns do not count (every part would carry the same ones), nor does an item that is too large
 * for any part's share. Reads only the plan: nothing is built for it. An import has its own rules (`importHintOf`): `estTokens` is
 * its prompt's estimate, which its plan does not carry.
 */
export function splitHintOf(p: Planned, estTokens = p.estTokens): BmoSplitHint | null {
  if (p.importUnits) return estTokens === undefined ? null : importHintOf(p, estTokens);
  const u = p.units;
  if (!u || !p.pack || (p.template.id !== "ask" && p.template.id !== "ask-digests")) return null;
  const hint = (level: BmoSplitHint["level"], reason: string): BmoSplitHint => ({ level, units: u.units.length, reason });
  const lost = p.pack.manifest.leftOut.filter((l) => l.by);
  const objects = lost.filter((l) => l.block === "objects").length;
  if (objects) return hint("needed", `${plural(objects, "object")} you named ${objects === 1 ? "does" : "do"} not fit in one turn`);
  if (p.estTokens !== undefined && sizeRefusal(p.task, p.estTokens, p.context)) return hint("needed", "it does not fit in one turn");
  const { shares } = partTemplate(!!p.digests);
  const fits = (l: LeftOut) => u.room === null || l.tokens === undefined || l.tokens <= (shares[l.block!] ?? 1) * u.room;
  const mine = lost.filter((l) => (l.of ?? []).some((id) => u.owners(id).length) && fits(l));
  if (!eachFits(p, u)) return null;
  const counts = SPLIT_WORDS.flatMap(([block, one, many]) => {
    const n = mine.filter((l) => l.block === block).length;
    return n ? [plural(n, one, many)] : [];
  });
  if (counts.length) return hint("offered", `${counts.length > 1 ? `${counts.slice(0, -1).join(", ")} and ${counts[counts.length - 1]}` : counts[0]} left out for size`);
  const small = p.pack.manifest.leftOut.filter((l) => l.small && (l.of ?? []).some((id) => u.owners(id).length)).length;
  return small ? hint("offered", `${plural(small, "file")} cut short for size`) : null;
}

/** The template of the parts of a question. `digests`: the question itself was built with some. */
export const partTemplate = (digests: boolean): Template => (digests ? withDigests(TEMPLATES["ask-part"]) : TEMPLATES["ask-part"]);

/** Whether every unit's own text fits in a turn of its own, beside the fixed text and the question: a split that would be refused is not offered. */
function eachFits(p: Planned, u: AskUnits): boolean {
  const limit = p.context.limits?.inputTokens;
  if (limit === undefined) return true;
  const room = limit - estimateTokens(partTemplate(!!p.digests).system(p.context.variant ?? "direct")) - estimateTokens((p.inputs as AskInput).question) - PART_LEAST;
  const ids = u.units.map((x) => x.id);
  return u.coreTokens(ids) <= room || ids.every((id) => u.coreTokens([id]) <= room);
}
/** The manifest, the lens and the part block of the smallest part, in tokens. */
const PART_LEAST = 200;

const SPLIT_WORDS: readonly [BlockName, string, string?][] = [
  ["code", "file"],
  ["decisions", "decision"],
  ["notes", "note"],
  ["stickies", "sticky note"],
  ["comments", "comment thread"],
  ["attached-files", "attached file"],
  ["facts", "scan fact"],
];

export const questionTooLong = (chars: number): string => `The question has ${chars} characters; at most ${BMO_ASK_LIMITS.questionChars}. Shorten it or ask in parts.`;

/** The turn that puts the parts' answers together (Wave 33): the question and the parts' statements, nothing of the model. */
function planCombine(env: BmoEnv, sel: Selectors, question: string, combine: CombineInput, full: TaskContext, fixedPrompt?: boolean): Planned {
  const src = env.view.src;
  const task = getTask("ask") as Task<unknown>;
  const idx = buildIndex(src.workspace);
  const { names, decisions: named } = answerNames(combine.parts, {
    objectName: (id) => (idx.elements.has(id) || idx.relationships.has(id) ? nameOf(src, id) : undefined),
    decisionTitle: (id) => src.decisions.find((d) => d.id === id && !d.error)?.title,
  });
  const inputs: AskInput = { question, lens: { name: ARCHITECT.name, sections: [] }, objects: [], history: [], combine: { parts: combine.parts, names, decisions: named } };
  return {
    task,
    template: templateFor("ask", sel),
    inputs,
    effect: EFFECT.ask,
    ...fitPack(task, inputs, { ...full, narrow: NARROW_COMBINE }, fixedPrompt),
    scope: { diagram: null, lens: null },
    ...(sel.conversation ? { conversation: sel.conversation } : {}),
  };
}

/**
 * The ask task: the question, the objects referred to (each with its neighbourhood), the context when none is,
 * decisions, scan facts and code excerpts of those objects (code when the lens shows it), doc sections that mention
 * them, and the earlier turns. The pack keeps each block within its share of the size limit (`packTokens`, else
 * `maxInputTokens`, minus the system text): the turns kept are the newest, unbroken (from the newest turn that does not fit, every older turn
 * goes too), then the last-ranked excerpts go; the preview says what went, and the manifest names each turn left out.
 * `passBudgetTokens`: the settings' budget, which (with the intake's and the block's share) caps the excerpts.
 *
 * A part of a split question (`sel.part`, Wave 33) is the same plan with fewer subjects: some of the objects, some children of
 * the one object, or some boxes of the diagram, each with its own notes, comments, decisions and code. What belongs to
 * another part is left out quietly, a picked thread too; the docs a person picked go with every part (they belong to the
 * question), docs that dp finds follow the part's own objects.
 */
export function planAsk(
  env: BmoEnv,
  sel: Selectors,
  opts: Sizes & Pick<PlanOptions, "passBudgetTokens" | "fixedPrompt" | "variant" | "measure" | "found" | "digests"> & { redaction?: RedactionScope } = {},
): Planned {
  const L = BMO_ASK_LIMITS;
  const task = getTask("ask") as Task<unknown>;
  const { passBudgetTokens } = opts;
  const full: TaskContext = {
    model: { workspace: env.view.src.workspace, sidecar: env.view.src.sidecar, decisions: env.view.src.decisions },
    code: env.view.code,
    variant: opts.variant ?? "direct",
    ...(opts.maxInputTokens === undefined ? {} : { maxInputTokens: opts.maxInputTokens }),
    ...(opts.packTokens === undefined ? {} : { packTokens: opts.packTokens }),
    ...(opts.limits ? { limits: opts.limits } : {}),
    ...(opts.redaction ? { redaction: opts.redaction } : {}),
    ...(env.sight ? { hidden: visibilityOf(env.view.src, undefined, () => readBeside(env)) } : {}),
  };
  const question = (sel.text ?? "").trim();
  if (!question) throw new ModelError('Type a question ("text").');
  if (question.length > L.questionChars) throw new ModelError(questionTooLong(question.length));
  for (const k of ["element", "relationship", "container", "level"] as const) {
    if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "ask": refer to objects with "refs".`);
  }
  if (sel.combine) return planCombine(env, sel, question, sel.combine, full, opts.fixedPrompt);
  const src = env.view.src;
  const lens = sel.lens ? lensOf(src, sel.lens) : ARCHITECT;
  const sections = lens.visibleSections;
  const idx = buildIndex(src.workspace);
  // A part of a question about several objects needs its own ones only (`partCovers`): another part's may be gone by now.
  const refs = sel.part?.by === "refs" ? refsLeft(env, sel.refs ?? []) : (sel.refs ?? []);
  for (const id of refs) if (!idx.elements.has(id) && !idx.relationships.has(id)) throw new ModelError(`There is no element or relationship "${id}" in this version of the model.`);
  const d = sel.diagram ? diagramFor(env, sel.diagram) : null;
  const shown = { sections, showTechnology: lens.showTechnology, showDescriptions: lens.showDescriptions };
  const text = (id: string, alone: boolean) => (idx.elements.has(id) ? askElementText(src, id, sections, alone) : askRelationshipText(src, id, sections));
  const split = askUnits(src, refs, d, text, (ids) => diagramText(narrowTo(d!, ids).diagram, shown, src.workspace), sel.part?.by);
  const part = sel.part ? { by: sel.part.by, ...partCovers(sel.part, split) } : null;
  // The objects this prompt is about: the ones referred to, or a part's.
  const subjects = !refs.length ? [] : part ? part.covers.map((c) => c.id) : refs;
  const own = new Set(subjects);
  const objects: BmoAskInfo["objects"] = subjects.map((id) => ({ id, name: nameOf(src, id), kind: idx.elements.has(id) ? idx.kindOf(id) : "relationship" }));
  const narrowed =
    part && d && !refs.length
      ? narrowTo(
          d,
          part.covers.map((c) => c.id),
        )
      : null;
  const dia = narrowed?.diagram ?? d;
  let ctxText: string | undefined;
  let kind: BmoAskInfo["context"] = "objects";
  if (!objects.length) {
    if (dia) {
      ctxText = diagramText(dia, shown, src.workspace);
      kind = "diagram";
    } else {
      ctxText = overviewText(src.workspace);
      kind = "overview";
    }
  }
  const viewing = objects.length && d ? `The person is looking at the diagram ${JSON.stringify(d.title)} (key ${d.key}).` : undefined;
  // Decisions, facts and docs are about the objects referred to; with none, about the diagram's boxes.
  const about = refs.length ? subjects : dia ? diagramIds(dia).filter((id) => !narrowed || narrowed.has(id)) : [];
  // Whose code a file is: the closest of the objects the question can be split by. A part leaves the files of the others alone.
  const pathsOf = (id: string): string[] => (idx.elements.has(id) ? elementSummary(idx, id).codePaths : relationshipSummary(idx.relationships.get(id)!).codePaths);
  const ownerOf = codeOwners((refs.length ? (split?.units.map((u) => u.id) ?? refs) : []).map((id) => ({ id, paths: pathsOf(id) })));
  const skip = part
    ? {
        skip: (rel: string) => {
          const of = ownerOf(rel);
          return of.length > 0 && !of.some((id) => own.has(id));
        },
      }
    : {};
  const codePaths = subjects.flatMap(pathsOf);
  // A left-out file asked for by key: only a file under the code paths of these objects. The gate still decides whether it is opened.
  const roots = codePaths.map((p) => trimSlashes(p.replace(/\\/g, "/"))).filter((p) => p && p !== ".");
  const askedFiles = (sel.include ?? [])
    .filter((k) => k.startsWith("file:"))
    .map((k) => k.slice("file:".length))
    .filter((p) => cleanRel(p) === p && pathsCover(roots, p) && !skip.skip?.(p) && env.view.code.kind(p) === "file");
  const { template, digests, digestExtras } = digestsIn(env, sel, opts.digests, full.variant!, full);
  const extras = extrasFor(env, {
    ids: about,
    fieldsOf: subjects,
    codePaths,
    terms: termsOf(src, refs.length ? subjects : elementsOf(src, about)),
    sections,
    lensName: lens.name,
    code: true,
    facts: true,
    docs: true,
    ...(passBudgetTokens === undefined ? {} : { codeCap: passBudgetTokens }),
    codeRoom: codeRoomOf(template, full.variant!, full, opts.fixedPrompt),
    codeShare: codeShareOf(template, full.variant!, full),
    found: opts.found,
    ownerOf,
    files: { maxFiles: opts.measure ? Math.min(1000, 2 * OBJECT_FILES * subjects.length) : askFiles(subjects.length), ...(askedFiles.length ? { must: askedFiles } : {}), ...skip },
    ...(opts.measure ? { noCodeCap: true } : {}),
    ...(part ? { fileShare: PART_FILE_SHARE } : {}),
    ...(sel.docs ? { selectedDocs: sel.docs } : {}),
    ...(sel.include ? { include: sel.include } : {}),
  });
  if (!refs.length && dia) extras.leftOut = [...(extras.leftOut ?? []), ...flowLeftOut(dia)];
  // Notes, sticky notes and threads of the objects referred to; with none, of the diagram; and the roles (who can do what here).
  const peopleScope: PeopleScope = refs.length
    ? { noteIds: subjects, stickyOn: subjects, threadIds: subjects, roles: true, ...(part ? { part: (id: string) => own.has(id) } : {}) }
    : dia
      ? { ...diagramPeople(dia), roles: true, ...(narrowed ? { part: narrowed.has } : {}) }
      : { noteIds: [], stickyOn: [], threadIds: [], roles: true };
  if (narrowed) peopleScope.noteIds = peopleScope.noteIds.filter((id) => narrowed.has(id));
  const people = peopleExtras(env, peopleScope, sel.threads);
  Object.assign(extras, people.extras);
  // The files attached to the objects referred to (with none, to the diagram and its objects), and to what the extras hold;
  // with the file on the person's computer they picked, when they did (Wave 16b).
  const local: LocalState = sel.localFile !== undefined ? { want: sel.localFile } : {};
  Object.assign(extras, withAttached(env, extras, refs.length ? subjects : peopleScope.noteIds, refs.length ? undefined : d?.key, local));
  Object.assign(extras, digestExtras);
  extras.include = includeOf(sel.include ?? [], extras, subjects, !!part);
  const given = sel.history ?? [];
  const inputs: AskInput = {
    question,
    lens: { name: lens.name, sections },
    objects: subjects.map((id) => text(id, !!part?.covers.find((c) => c.id === id)?.alone)),
    objectIds: subjects,
    ...(ctxText !== undefined ? { context: ctxText } : {}),
    ...(viewing ? { viewing } : {}),
    history: [...given],
    extras,
    ...(part ? { part: { index: sel.part!.index, of: sel.part!.of, covers: part.covers, others: part.others } } : {}),
  };
  // With no object named, a diagram is what the task's own advice is about.
  const narrow = part ? narrowPart(src, part.by, part.covers, refs) : extras.include.size ? NARROW_INCLUDE : refs.length ? narrowAsk(src, refs) : dia ? null : NARROW_OVERVIEW;
  const { context, pack, estTokens } = fitPack(task, inputs, narrow ? { ...full, narrow } : full, opts.fixedPrompt);
  const droppedTurns = pack ? pack.manifest.leftOut.filter((l) => l.block === "earlier-conversation").length : 0;
  const ask: BmoAskInfo = { objects, context: kind, history: { sent: given.length - droppedTurns, given: given.length }, trimmed: askTrimmed(pack, extras.leftOut ?? [], env.view.code.label) };
  return {
    task,
    template,
    inputs,
    context,
    effect: EFFECT.ask,
    ask,
    ...(pack ? { pack } : {}),
    ...(estTokens === undefined ? {} : { estTokens }),
    ...(digests ? { digests } : {}),
    ...(split
      ? {
          units: {
            ...split,
            room: packBudget(partTemplate(!!digests).system(full.variant!), full),
            codeCap: Math.min(passBudgetTokens ?? Infinity, readIntake(env.project.root).intake.settings.passBudgetTokens),
          },
        }
      : {}),
    scope: { diagram: d ? { key: d.key, title: d.title } : null, lens: { id: lens.id, name: lens.name } },
    ...(sel.conversation ? { conversation: sel.conversation } : {}),
    // A lens that shows no code gets none. What is found for a question that names nothing goes with its first part.
    ...(sections.includes("code") && (refs.length || !part || sel.part!.index === 1) ? { look: { in: refs.length ? codePaths : null, ...skip, texts: [question] } } : {}),
    pickableThreads: people.pickable,
    ...localFields(env, local),
  };
}

/**
 * The keys of `include` that hold here (Wave 33). A key must name something this question offers to the pack anyway: an object it
 * is about, one of its notes, decisions, comments, facts, digests or docs, or a code file of its objects that the gate opened. Anything
 * else is refused in words, a file picked on this computer too (it is for one run, and a stored turn keeps the keys). In a part
 * (`quiet`) a key of another part is left alone.
 */
function includeOf(keys: readonly string[], x: PackExtras, subjects: readonly string[], quiet: boolean): Set<string> {
  const known = new Set(subjects.map((id) => `object:${id}`));
  for (const list of [x.decisions, x.notes, x.stickies, x.comments, x.attachedFiles, x.roles, x.facts, x.digests, x.code, x.docs])
    for (const it of list ?? []) if (!it.key.startsWith(LOCAL_FILE_KEY)) known.add(it.key);
  if (!quiet)
    for (const k of keys) {
      if (known.has(k)) continue;
      const closed = x.leftOut?.find((l) => l.key === k && l.reason.startsWith("not opened"));
      throw new ModelError(
        `"include": ${closed ? `${closed.what} is ${closed.reason}` : `"${k.slice(0, 120)}" is not something this question reads. Use what the preview lists as left out for size`}.`,
      );
    }
  return new Set(keys.filter((k) => known.has(k)));
}

// ------------------------------------------------------------------ preview and run

/** Where a run goes: the plugged-in backend (tests), or what the settings say. `command`: the command backend's program and
 *  arguments, exactly as configured, with its timeout (Wave 25b); `keepAliveSeconds`: how long Ollama keeps the model loaded
 *  after the run, when the settings say so (Wave 14a). The preview shows it and the hash covers it. */
export type Destination = BmoDestination;

export function destinationOf(s: BmoSettings, injected: Backend | null): Destination {
  if (injected) return { provider: injected.id, model: null, host: null };
  const cmd = effectiveCommand(s);
  // The command backend: no host (the program runs on this machine); "model" names the program for the run log.
  if (cmd) return { provider: "command", model: path.posix.basename(cmd.argv[0]!), host: null, command: cmd };
  const base = settingsBase(s);
  const keep = s.backend === "direct" && s.provider === "ollama" ? s.keepAliveSeconds : undefined;
  return { provider: s.provider ?? null, model: effectiveModel(s), host: base ? new URL(base).host : null, ...(keep === undefined ? {} : { keepAliveSeconds: keep }) };
}

/**
 * The hash a run must be confirmed with: the prompt's, where it goes, and the "send as it is" choice (Wave 25a, in its
 * canonical form; without one the hash is what it was before). A settings change between the preview and the run (another
 * provider, host or model) or another choice makes the hash differ, so the run is refused. The command backend's whole
 * argument list and its timeout are covered too (Wave 25b): another command, or another timeout, is another hash. So are
 * how long the model stays loaded and the limits of a known context window (Wave 14a: its tokens, the reply's and the
 * prompt's; not where it was found); without them the hash is what it was before.
 */
export const confirmHashOf = (promptHash: string, dest: Destination, sendAsIs?: BmoSendAsIs | null, limits?: BmoRunLimits | null): string => {
  const h = createHash("sha1")
    .update(promptHash, "utf-8")
    .update("\u0000", "utf-8")
    .update(JSON.stringify([dest.provider, dest.host, dest.model]), "utf-8");
  if (dest.command) h.update("\u0000command\u0000", "utf-8").update(JSON.stringify([dest.command.argv, dest.command.timeoutSeconds]), "utf-8");
  if (dest.keepAliveSeconds !== undefined) h.update("\u0000keepAlive\u0000", "utf-8").update(String(dest.keepAliveSeconds), "utf-8");
  if (limits) h.update("\u0000window\u0000", "utf-8").update(JSON.stringify([limits.window.tokens, limits.replyTokens, limits.inputTokens]), "utf-8");
  if (sendAsIs) h.update("\u0000sendAsIs\u0000", "utf-8").update(JSON.stringify(canonicalSendAsIs(sendAsIs)), "utf-8");
  return h.digest("hex");
};

/** The "send as it is" choice a plan was built with, or null. */
export const sendAsIsOf = (plan: Planned): BmoSendAsIs | null => plan.context.redaction?.sendAsIs ?? null;

/** The hash a plan's prompt is confirmed with: `confirmHashOf` with the plan's choice and the limits of its context window. */
export const planHashOf = (plan: Planned, promptHash: string, dest: Destination): string => confirmHashOf(promptHash, dest, sendAsIsOf(plan), plan.context.limits);

/**
 * What a built prompt of `plan` masked and let through (Wave 25a), from its redaction; refused (`BmoError` "refused", 422)
 * when an item of the "send as it is" choice is not a masked item of this prompt, or is one of a hidden path; for a part of an
 * import, and for an answer that goes onto the cards, also when dp could not keep the value out of the stored answer.
 */
export function maskReportOf(plan: Planned, p: { pack: ContextPack; attachments: readonly { path: string; first?: number; lines: number }[] }): MaskReport {
  const scope = plan.context.redaction;
  if (!scope) return { masked: [], sentAsIs: [], notMasked: [], unknown: [] };
  const r = scope.report(new Set(p.pack.placed), p.attachments);
  if (r.unknown.length) {
    const u = r.unknown[0]!;
    if (isHidden(u.file)) throw new BmoError("refused", `${u.file} is a hidden path (a name starting with a dot): its values are always masked, so none of them can be sent as it is.`);
    throw new BmoError(
      "refused",
      `"sendAsIs" names ${r.unknown.length === 1 ? "an item" : `${r.unknown.length} items`} that ${r.unknown.length === 1 ? "is" : "are"} not masked in this prompt (first: ${u.file} line ${u.line}${u.key ? ` key ${u.key}` : ""}). Pick from the preview's masked items.`,
    );
  }
  // The file of a part of an import is kept whole or not at all: refused here, before the answer is paid for.
  if (plan.importPart && !scope.sentValues().complete)
    throw new BmoError(
      "refused",
      "dp cannot tell one of the values you want to send as it is from the text around it, so it could not keep it out of the stored answer, and the answer of this part has to be stored for the draft. Leave that item masked.",
    );
  if (plan.cards && !scope.sentValues().complete)
    throw new BmoError(
      "refused",
      `What BMO answers here is added to the questions of the guided import, and everyone in the project can open them, so dp has to keep the values you send as they are out of it. ${
        scope.sendAsIs === "all"
          ? "It cannot do that for all of them at once. Pick the items one by one, or leave them masked."
          : "It cannot tell one of them from the text around it. Leave that item masked."
      }`,
    );
  return r;
}

/** What the preview says of the picked file: whether its text is in the prompt (its item was placed), and why not. */
function localFileShown(f: PickedFile, placed: readonly string[], task: TaskId): BmoLocalFileRead {
  const shown = { path: f.path, name: f.name, bytes: f.bytes, redactions: f.redactions };
  if (f.key !== null && placed.includes(f.key)) return { ...shown, sent: true };
  const why =
    f.key === null ? "dp could not check it for secrets" : `it does not fit in this prompt's share for ${task === "import-level" ? "what people wrote and the files they named" : "attached files"}`;
  return { ...shown, sent: false, notSent: why };
}

/**
 * The names people know the files of the masked items by, where `file` is dp's own key: an attached file's, and that of a file on
 * the person's computer. Two files with one name are told apart, because a person ticks a value by its row.
 */
function fileNames(p: { pack: ContextPack; attachments: readonly { path: string }[] }, items: readonly { file: string }[]): Map<string, string> {
  const found = new Map<string, { name: string; more: string; always: boolean }>();
  for (const { file } of items) {
    if (file.startsWith(LOCAL_FILE_KEY)) found.set(file, { name: file.slice(LOCAL_FILE_KEY.length), more: "on this computer", always: false });
    else if (file.startsWith(ATTACHMENT_KEY)) {
      const hash = file.slice(ATTACHMENT_KEY.length);
      // No name where the name itself held a value that was hidden: it is not shown here either.
      const name = p.pack.index.attachments?.get(hash)?.name ?? null;
      found.set(file, { name: name ?? "attached file", more: hash.slice(0, 8), always: name === null });
    }
  }
  const taken = [...[...found.values()].map((x) => x.name), ...p.attachments.map((x) => x.path)];
  return new Map([...found].map(([file, x]) => [file, x.always || taken.filter((n) => n === x.name).length > 1 ? `${x.name} (${x.more})` : x.name]));
}

/** The program of the command backend runs in the project's folder and can read all of it, so a person with a rule gets no answer from it (Wave 19). */
function refuseCommand(dest: Destination): void {
  if (dest.command) throw new BmoError("refused", NEEDS_WHOLE);
}

/**
 * The exact prompt of a plan, the files in it and its hash. Throws BmoError (`refused`, `too-large`) when it cannot be built.
 * `others`: with sign-in on, what `seenByOf` needs to say who can read what is in each block.
 */
export function previewOf(plan: Planned, s: BmoSettings, dest: Destination, others?: readonly (ContextPack | null)[] | null): BmoPreview {
  const { call } = plan;
  if (plan.builtFor !== undefined) refuseCommand(dest);
  const p = preview(plan.task, plan.inputs, plan.context);
  const m = maskReportOf(plan, p);
  const choice = sendAsIsOf(plan);
  const problem = plan.context.redaction?.notSecretProblem;
  const tooLarge = sizeRefusal(plan.task, p.estTokens, plan.context)?.message ?? null;
  const split = splitHintOf(plan, p.estTokens);
  const lost = split || tooLarge !== null ? null : importLossOf(plan);
  const names = fileNames(p, [...m.masked, ...m.sentAsIs, ...m.notMasked]);
  const named = <T extends BmoMaskedItem>(x: T): T => {
    const name = names.get(x.file);
    return name === undefined ? x : { ...x, name };
  };
  return {
    ...(plan.builtFor === undefined ? {} : { builtFor: plan.builtFor }),
    task: p.task,
    output: p.output,
    promptVersion: p.promptVersion,
    template: p.template,
    pack: others === undefined ? p.pack.info : { ...p.pack.info, blocks: seenByOf(p.pack, others) },
    scope: plan.scope,
    hash: planHashOf(plan, p.hash, dest),
    estTokens: p.estTokens + (plan.context.notBuiltTokens ?? 0),
    maxInputTokens: plan.context.maxInputTokens ?? null,
    limits: plan.context.limits ?? null,
    tooLarge,
    destination: dest,
    files: p.attachments.map(({ path, first, bytes, lines, redactions, found }) => ({
      path,
      ...(first === undefined ? {} : { first }),
      bytes,
      lines,
      redactions,
      ...(found ? { found: { rank: found.rank, words: [...found.words] } } : {}),
    })),
    ...(plan.search ? { search: plan.search } : {}),
    ...(call ? { call: { part: call.shown.part, pieces: call.pieces, cut: call.cut, withoutBodies: call.withoutBodies, folder: plan.context.variant === "handoff" ? BMO_HANDOFF_FOLDER : null } } : {}),
    redactions: p.redactions,
    system: p.system,
    user: p.user,
    // The command backend runs a program on this machine: no price applies, whatever the settings keep.
    estCost: dest.command ? null : estimateCost(s, p.estTokens),
    ...(plan.ask ? { ask: plan.ask } : {}),
    ...(plan.pickableThreads ? { pickableThreads: plan.pickableThreads } : {}),
    ...(plan.pickableLocalFiles ? { pickableLocalFiles: plan.pickableLocalFiles } : {}),
    ...(plan.review ? { review: plan.review } : {}),
    ...(plan.localFile ? { localFile: localFileShown(plan.localFile, p.pack.placed, plan.task.id) } : {}),
    masked: m.masked.map(named),
    sentAsIs: m.sentAsIs.map(named),
    notMasked: m.notMasked.map(named),
    ...(choice ? { sendAsIs: choice } : {}),
    ...(problem ? { notSecretProblem: problem } : {}),
    ...(split ? { split } : {}),
    ...(lost !== null ? { lost } : {}),
  };
}

/**
 * The answer was not usable: what is wrong, by JSON pointer, and the text to paste back to BMO. `reply`: the reply has no JSON answer
 * that dp can read, in the words of the paste box.
 */
export class BmoInvalid extends Error {
  constructor(
    readonly errors: FieldError[],
    readonly pasteBack: string,
    readonly warnings: FieldError[] = [],
    readonly reply: Pick<BmoRunFailure, "problem" | "problemText"> = {},
  ) {
    super(
      `The answer could not be used: ${errors.length} problem${errors.length === 1 ? "" : "s"}.${errors[0] ? ` First: ${errors[0].pointer ? `${errors[0].pointer}: ` : ""}${errors[0].message}` : ""}`,
    );
    this.name = "BmoInvalid";
  }
}

/** The run's hash is not the one that was shown: the model, the code, the inputs or the context window (one that Ollama reported
 *  then and not now, too) changed since the preview. */
export class StalePreview extends BmoError {
  constructor(message = STALE_PREVIEW) {
    super("refused", message);
    this.name = "StalePreview";
  }
}

/** The same for the prompt of a plan: a call can also have gone on since. */
export const staleOf = (plan: Pick<Planned, "call">): StalePreview => new StalePreview(plan.call ? STALE_CALL : STALE_PREVIEW);

/** What a run record says of the search for a prompt: nothing when it holds no found code. */
export const searchRecord = (plan: Pick<Planned, "found">, p: Pick<ReturnType<typeof preview>, "attachments">): Pick<Parameters<typeof logRun>[1], "search"> =>
  plan.found ? { search: { k1: K1, b: PIECE_B, found: p.attachments.flatMap((a) => (a.found ? [{ path: a.path, first: a.first ?? 1, lines: a.lines, rank: a.found.rank }] : [])) } } : {};

/** While BMO answered (or dp searched the code for the prompt), the person's role or what it hides changed: the answer is about parts that they may not see now, so it is neither shown nor stored. */
export class SightChanged extends BmoError {
  constructor(what: "answer" | "search" = "answer") {
    super(
      "refused",
      what === "answer"
        ? "What you can see in this project changed while BMO answered, so the answer is not shown. Ask again."
        : "What you can see in this project changed while dp searched the code, so nothing was sent. Ask again.",
    );
    this.name = "SightChanged";
  }
}

export interface RunDeps {
  env: BmoEnv;
  settings: BmoSettings;
  backend: Backend;
  dest: Destination;
  /** The `.dp` folder (hub or project) the run log goes to. */
  dpDir: string;
  /** The signed-in user, or null. */
  who: string | null;
  /** Credit for a draft an import file makes (default: the Drafts' author). */
  author?: string | null;
  /** What the person's role sees now, asked again when the answer is there (Wave 19): null for a person who sees everything, undefined for one who may not open the project any more. Left out: as at the start. */
  sightNow?: () => Sight | null | undefined;
  /** Asked right after that: throws when the person may not run BMO any more, or not see the call it is about, and then gets no answer. */
  rightsNow?: () => void;
  /** Takes the checked file of a part of an import (`Planned.importPart`), which makes no draft of its own (Wave 33). */
  onImportPart?: (file: ImportFile, warnings: FieldError[]) => void;
  /** Takes the checked file of a whole import task instead of making a draft (Wave 15b). */
  onImportFile?: (file: ImportFile, warnings: FieldError[]) => BmoCardsMade;
  /** Takes the checked answer of a `digest-summary`, to keep it as a proposal (`keepSummary`, Wave 22): what became of it. Left out: the person sees it, and nothing is kept. */
  onSummary?: (made: SummaryAnswer) => Promise<BmoSummaryMade>;
  signal?: AbortSignal;
}

/** The answer to a `digest-summary`, and what it was made from. */
export interface SummaryAnswer {
  /** The part, and the fingerprint of the digest that the prompt held. */
  id: string;
  fingerprint: string;
  answer: BmoCitedAnswer;
  backend: string | null;
  model: string | null;
  sent: SentValues | undefined;
}

const freeTitle = (drafts: Drafts, base: string): string => {
  const taken = new Set(drafts.list().map((d) => d.title));
  for (let n = 1; ; n++) {
    const t = n === 1 ? base : `${base} (${n})`;
    if (!taken.has(t)) return t;
  }
};

const IMPORT_TITLE: Record<string, string> = {
  "describe-to-model": "BMO: from a description",
  "suggest-labels": "BMO: relationship labels",
};

/** What an import file is made into a draft with, besides the file: the task that asked for it and who answered. */
export interface ImportDraftFrom {
  task: TaskId;
  level?: string | undefined;
  /** describe-to-model: the description, for the check of the notes. */
  text?: string;
  /** The answer was asked in parts: which of them the draft holds. */
  parts?: { of: number; used: number[] };
  backend: string | null;
  model: string | null;
  author?: string | null | undefined;
}

/** The draft of an import file that a task gave: the title, the description and the options are the task's, never the file's. */
export function makeImportDraft(env: Pick<BmoEnv, "project" | "drafts" | "disk">, file: ImportFile, o: ImportDraftFrom): ImportDraftResult {
  const task = getTask(o.task);
  const base = task.id === "import-level" ? `BMO: import ${(o.level ?? "").toUpperCase()}` : (IMPORT_TITLE[task.id] ?? "BMO import");
  // Where the answer came from is set by the server, whatever the answer says about itself.
  const stamped: ImportFile = { ...file, source: { kind: "bmo", ...(o.backend ? { backend: o.backend } : {}), ...(o.model ? { model: o.model } : {}) } };
  const { parts } = o;
  const which = !parts ? "" : parts.used.length === parts.of ? ` in ${parts.of} parts` : `, from ${plural(parts.used.length, "part")} of ${parts.of} (${parts.used.join(", ")})`;
  env.project.reloadIfChanged();
  // In one lock with the title, so that another dp process does not take it meanwhile.
  const r = env.drafts.saving(() =>
    importToDraft(env.drafts, stamped, {
      title: freeTitle(env.drafts, base),
      description: `Proposed by BMO (${task.id}, prompt ${task.promptVersion})${which}. Review each item before accepting it.`,
      author: o.author,
      code: env.disk,
      ...(task.id === "describe-to-model" ? { sourceText: o.text ?? "" } : {}),
      // Suggested labels replace the current ones (COD-02); the draft's review is the approval. Chosen here by the task, never by the file.
      ...(task.id === "suggest-labels" ? { replaceDescriptions: true } : {}),
    }),
  );
  return { draftId: r.draftId, report: r.report, warnings: r.warnings, checklistAdded: r.checklistAdded };
}

/**
 * Run a plan: rebuild the prompt, refuse unless it is the one confirmed (`StalePreview`), send it to the backend,
 * check the answer and carry it out (see the file header). Throws `BmoError` (including `StalePreview`),
 * `BmoInvalid`, or a `ModelError` when carrying the answer out fails.
 */
export async function runBmo(deps: RunDeps, plan: Planned, confirmHash: string): Promise<BmoRunResult> {
  if (viewIn(deps.env)) refuseCommand(deps.dest);
  const p = preview(plan.task, plan.inputs, plan.context);
  if (!confirmHash || confirmHash !== planHashOf(plan, p.hash, deps.dest)) throw staleOf(plan);
  const masks = maskReportOf(plan, p);
  const when = new Date().toISOString();
  const log = (
    outcome: Parameters<typeof logRun>[1]["outcome"],
    extra: { error?: string; usage?: { inputTokens?: number; outputTokens?: number }; citations?: Parameters<typeof logRun>[1]["citations"] } = {},
  ) => {
    try {
      logRun(
        deps.dpDir,
        {
          task: plan.task.id,
          template: p.template,
          promptVersion: plan.task.promptVersion,
          sampling: samplingFor(deps.dest.provider ?? deps.backend.id, deps.dest.model),
          ...(plan.context.limits ? { limits: plan.context.limits } : {}),
          ...(deps.dest.keepAliveSeconds === undefined ? {} : { keepAliveSeconds: deps.dest.keepAliveSeconds }),
          ...(plan.conversation ? { conversation: plan.conversation } : {}),
          ...(plan.call ? { call: plan.call.shown.id } : {}),
          pack: { hash: p.pack.info.hash, blocks: p.pack.info.blocks, leftOut: p.pack.info.leftOut },
          promptHash: p.hash,
          provider: deps.dest.provider ?? deps.backend.id,
          model: deps.dest.model,
          host: deps.dest.host,
          who: deps.who,
          when,
          outcome,
          attachments: p.attachments.map((a) => ({ path: a.path, bytes: a.bytes })),
          ...searchRecord(plan, p),
          // Where values went unmasked (file, line, key; never a value). The prompt, which holds them, is logged only with keepPrompts, as before.
          ...(masks.sentAsIs.length || masks.notMasked.length ? { unmasked: { sentAsIs: masks.sentAsIs, notMasked: masks.notMasked } } : {}),
          prompt: { system: p.system, user: p.user },
          ...extra,
        },
        deps.settings.keepPrompts,
      );
    } catch (e) {
      // The answer is already paid for; a log that cannot be written must not hide it. The server log says so.
      logError(`designPerspectives: could not write the BMO run log: ${(e as Error).message}`);
    }
  };

  const { sight, view } = deps.env;
  const saw = shownKey(sight ?? null, deps.env);
  let outcome;
  let read: PasteCheck | null = null;
  const backend: Backend = {
    id: deps.backend.id,
    run: async (req) => {
      const r = await deps.backend.run(req);
      // The answer to a handoff goes back to the agent that wrote it, with every problem; one that was pasted was looked at before.
      if (deps.backend.id === "handoff") return r;
      read = checkPaste(typeof r?.text === "string" ? r.text : "", pasteExpectedOf(plan.task));
      // What the paste box takes, a run takes too: a sentence behind the JSON is no reason to lose the answer.
      return read.ok && read.json.startsWith("{") ? { ...r, text: read.json } : r;
    },
  };
  try {
    outcome = await runTask(plan.task, plan.inputs, plan.context, backend, p.hash, deps.signal ? { signal: deps.signal } : {});
  } catch (e) {
    const err = asBmoError(e);
    log(err.kind, { error: err.message });
    throw err;
  }
  const usage = outcome.usage;
  // Before anything of the answer goes out, what is wrong with it too: it was made from what the person could see when they asked.
  const now = deps.sightNow ? deps.sightNow() : (sight ?? null);
  // `undefined`: they may see nothing at all any more.
  if (sight || now !== null) {
    view.src.reloadIfChanged();
    if (!now || shownKey(now, deps.env) !== saw) {
      const changed = new SightChanged();
      log(changed.kind, { ...(usage ? { usage } : {}), error: changed.message });
      throw changed;
    }
  }
  try {
    deps.rightsNow?.();
  } catch (e) {
    log("refused", { ...(usage ? { usage } : {}), error: "The person may not have the answer any more." });
    throw e;
  }
  const info = { usage: usage ?? null, model: outcome.model ?? deps.dest.model, estCost: usage ? estimateCost(deps.settings, usage) : null };
  const res = outcome.result;
  if (!res.ok) {
    log("invalid", { ...(usage ? { usage } : {}), error: `The answer had ${res.errors.length} problem${res.errors.length === 1 ? "" : "s"}.` });
    const pc = read as PasteCheck | null;
    throw new BmoInvalid(res.errors, res.pasteBack, [], pc && !pc.ok ? { problem: pc.problem, problemText: replyProblemText(pc) } : {});
  }
  try {
    let result: BmoRunResult;
    if (res.output === "text") {
      const { ok: _ok, ...text } = res;
      result = { ...text, ...info };
      const [of] = plan.task.id === "digest-summary" ? (plan.digests?.parts ?? []) : [];
      if (of && deps.onSummary) {
        const { id, fingerprint } = of;
        result.summary = await deps.onSummary({ id, fingerprint, answer: res.answer, backend: deps.dest.provider ?? deps.backend.id, model: info.model, sent: plan.context.redaction?.sentValues() });
      }
    } else if (res.output === "import-file" && plan.importPart) {
      deps.onImportPart?.(res.file, res.warnings);
      result = { output: "import-part", proposal: proposalOf(res.file, res.warnings), ...info };
    } else if (res.output === "import-file" && deps.onImportFile) result = { output: "import-cards", ...deps.onImportFile(res.file, res.warnings), ...info };
    else if (res.output === "import-file") {
      const { level, text } = plan.inputs as { level?: string; text?: string };
      const from: ImportDraftFrom = { task: plan.task.id, level, ...(text === undefined ? {} : { text }), backend: deps.backend.id, model: info.model, author: deps.author };
      result = { output: "import-file", ...makeImportDraft(deps.env, res.file, from), ...info };
    } else {
      const id = plan.draftId!;
      const taken = deps.env.drafts.decisionNumbers(); // above main's and every open draft's numbers
      const file: EditFn<{ id: string; file: string; title: string }> = (_ws, sc, decs) => {
        const did = decisions.createDecision(decs, res.decision, { taken, proposedBy: "BMO", characteristics: sc.characteristics.map((c) => c.name) }); // BMO filed it (status always proposed)
        const d = decs.find((x) => x.id === did)!;
        return { id: did, file: d.file, title: d.title };
      };
      const draft = deps.env.drafts.get(id);
      const made = sight ? editSeen(draft, sight.see(draft, deps.env.drafts.base(id)), file) : draft.edit(file);
      result = { output: "decision", decision: made, ...info };
    }
    log("ok", { ...(usage ? { usage } : {}), ...(res.output === "text" ? { citations: res.answer.counts } : {}) });
    return result;
  } catch (e) {
    log("invalid", { ...(usage ? { usage } : {}), error: e instanceof Error ? e.message : "The answer could not be carried out." });
    if (e instanceof ImportRejected) throw new BmoInvalid(e.errors, pasteBackText(plan.task.id, e.errors), e.warnings);
    throw e;
  }
}

/** The task list the status shows. */
export const taskList = () => TASK_IDS.map((id) => ({ id, title: TASKS[id].title, output: TASKS[id].output }));

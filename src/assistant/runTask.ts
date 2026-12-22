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
 *   The chat (`ask`) is the same: the conversation lives in the browser tab; earlier turns come back as selectors, are
 *   checked and capped, and are placed in a data block marked as earlier conversation, never in the system text.
 * - "import-file": `importToDraft` makes a draft (credited to the caller); the file's `source` is set by the server.
 * - "decision": `createDecision` in the selected draft, status proposed, one undo step.
 * An answer that cannot be used is `BmoInvalid` (errors and the text to paste back); nothing is repaired.
 *
 * Every run that reached the backend is logged (`logRun`): who, task, template, hash, destination, sampling, usage, outcome,
 * the files sent and the pack; never the key, and the prompt only with `keepPrompts`.
 *
 * What a text prompt holds is decided here, as items for the context pack (`contextPack.ts`): the subject, the decisions
 * about it, scan facts, code excerpts and Markdown doc sections through the file gate, and what was left out and why.
 */

import { createHash } from "node:crypto";
import path from "node:path";
import { cleanRel, filesOf, type CodeGate, type CodeSource } from "../core/codeFiles.js";
import { ImportReader } from "../core/importReader.js";
import { diagramOf, diffModels } from "../core/diff.js";
import * as decisions from "../core/decisions.js";
import type { Drafts } from "../core/drafts.js";
import { logError } from "../core/logContext.js";
import { keyCodeHints } from "../core/keyCode.js";
import { buildIndex, elementSummary, ModelError, pathsCover, relationshipSummary } from "../core/modelEdits.js";
import { isHidden, LOCAL_PATH_MAX, realLoose, trimSlashes, withRealpathMemo } from "../core/util.js";
import { NotFound, ownFolders, type ModelSource, type Project } from "../core/project.js";
import { checkProject, diffMarkdown } from "../core/cliReports.js";
import { ARCHITECT, BUILTIN_LENSES, REMOVED_LENS_IDS, SECTIONS } from "../core/designPerspectivesFile.js";
import { ImportRejected, importToDraft } from "../import/importer.js";
import { AttachmentStore, attachmentsPath } from "../core/attachments.js";
import { CommentStore, commentsPath, targetNamesIn, targetsIn } from "../core/comments.js";
import { rolesFor } from "../core/roles.js";
import { readEvidence } from "../import/scan.js";
import {
  AMBIGUOUS_MAX,
  BMO_ASK_LIMITS,
  type AmbiguousImport,
  type BmoAskInfo,
  type BmoLocalFileRead,
  type BmoPickableLocalFile,
  type BmoPickableThread,
  type BmoPreview,
  type BmoRunResult,
  type BmoSendAsIs,
  type CommentThread,
  type Decision,
  type Diagram,
  type FieldError,
  type ImportFile,
  type Lens,
} from "../shared/types.js";
import { asBmoError, BmoError, type Backend } from "./backend.js";
import { loadCorpus, searchHelp, type HelpSection } from "./help.js";
import { buildInputs, parseHandoffRequest } from "./importTasks.js";
import { logRun, samplingFor } from "./providerBackend.js";
import { factLine, objectExcerpts, type ObjectExcerptOptions } from "./codeExcerpts.js";
import { importExcerptOptions, importFiles } from "./importChoices.js";
import { decisionItem, docItems, factItem, fieldLeftOuts, fileItem, NO_HIDDEN, type ContextPack, type LeftOut, type PackItem, type VisibilityRule } from "./contextPack.js";
import { authorLookupFromFiles, commentItems, MAX_PICKED_THREADS, rolesItem, type AuthorLookup } from "./packComments.js";
import { attachedFiles, type AttachmentReader, type PickedFile } from "./packAttachments.js";
import { diagramStickyItems, noteItems, objectStickyItems, objectWords } from "./packNotes.js";
import { accessPhrase, conditionPhrase, diagramText, objectText, overviewText, parentChain } from "./modelText.js";
import { fileGate, searchGate } from "./fileGate.js";
import { keyCodeBlockText } from "./keyCodeProposals.js";
import { templateFor, type Template, type Variant } from "./prompts.js";
import { buildWithRedaction, canonicalSendAsIs, RedactionScope, withRedaction, type MaskReport } from "./redact.js";
import { readNotSecret } from "./notSecret.js";
import { estimateCost, effectiveCommand, effectiveModel, runTokenLimit, destination as settingsBase, type BmoSettings } from "./settings.js";
import {
  getTask,
  pasteBackText,
  preview,
  runTask,
  TASK_IDS,
  TASKS,
  type AskInput,
  type AskTurn,
  type ChallengeInput,
  type DraftChangesInput,
  type ExplainInput,
  type PackExtras,
  type ProposeKeyCodeInput,
  type HelpInput,
  type Task,
  type ResolveImportsInput,
  type TaskContext,
  type TaskId,
} from "./tasks.js";

// ------------------------------------------------------------------ selectors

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
  /** explain, ask: a lens, by ID or name (ask: the Architect lens when not given). */
  lens?: string;
  /** ask: the IDs of the elements and relationships the person referred to (at most BMO_ASK_LIMITS.refs). */
  refs?: string[];
  /** ask: earlier turns of the chat, oldest first (at most BMO_ASK_LIMITS.turns). */
  history?: AskTurn[];
  /** ask: the conversation's ID (`^[a-z0-9-]{1,40}$`, made by the client). Recorded in the run log; never in the prompt. */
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
   */
  localFile?: string;
  /**
   * Wave 25a (COD-03): send masked values as they are in this run: "all", or items of the preview's `masked` list (file, line
   * and key name; never a value). Each must be one of this prompt's masked items, else the preview is refused; the hash covers
   * the choice. Never applies to a value in a hidden path (`.env.example`), under `.dp/` or in a deny-listed name.
   */
  sendAsIs?: BmoSendAsIs;
}

const SELECTOR_KEYS = ["task", "level", "container", "text", "diagram", "element", "relationship", "lens", "refs", "history", "conversation", "docs", "threads", "localFile", "sendAsIs"] as const;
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
  if (b.level !== undefined) {
    if (b.level !== "c1" && b.level !== "c2" && b.level !== "c3") throw new ModelError('"level" must be c1, c2 or c3.');
    out.level = b.level;
  }
  if (b.text !== undefined) {
    if (typeof b.text !== "string") throw new ModelError('"text" must be text.');
    out.text = b.text;
  }
  if ((b.refs !== undefined || b.history !== undefined) && task !== "ask") throw new ModelError('"refs" and "history" are only for the task "ask".');
  if (b.refs !== undefined) out.refs = parseRefs(b.refs);
  if (b.history !== undefined) out.history = parseHistory(b.history);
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
    if (task !== "explain" && task !== "ask" && task !== "challenge") throw new ModelError('"localFile" is only for the tasks "explain", "ask" and "challenge".');
    if (typeof b.localFile !== "string" || !b.localFile || b.localFile.length > LOCAL_PATH_MAX)
      throw new ModelError(`"localFile" must be the path of a file on your computer as it is attached (text up to ${LOCAL_PATH_MAX} characters).`);
    out.localFile = b.localFile;
  }
  if (b.sendAsIs !== undefined) out.sendAsIs = parseSendAsIs(b.sendAsIs);
  return out;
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

function parseRefs(v: unknown): string[] {
  const L = BMO_ASK_LIMITS;
  if (!Array.isArray(v)) throw new ModelError('"refs" must be a list of element or relationship IDs.');
  if (v.length > L.refs) throw new ModelError(`"refs" holds ${v.length} IDs; at most ${L.refs} objects can be referenced in one question.`);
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
}

/** The pick of a file on the person's computer (Wave 16b): what the person asked for, and what the pack made of it. */
interface LocalState {
  want?: string;
  pickable?: BmoPickableLocalFile[];
  read?: PickedFile;
}

/** A plan's fields for the pick: the files a person may pick (only where reading one is allowed) and the one read. */
const localFields = (env: BmoEnv, l: LocalState): Pick<Planned, "pickableLocalFiles" | "localFile"> => ({
  ...(env.readLocal && l.pickable?.length ? { pickableLocalFiles: l.pickable } : {}),
  ...(l.read ? { localFile: l.read } : {}),
});

/** How a plan is built: the settings' budget (it caps the code and sets the size over which a run is refused) and the variant. */
export interface PlanOptions {
  passBudgetTokens?: number;
  /** "direct" (default): the backend gets only the prompt. "handoff": the prompt is written for a person's own agent. */
  variant?: Variant;
  /** help: the help sections to search (default: `loadCorpus()`, dp's own docs). Tests give their own. */
  helpCorpus?: HelpSection[];
}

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
  const all = [...BUILTIN_LENSES, ...src.sidecar.lenses] as Lens[];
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
export function relationshipText(src: ModelSource, id: string, sections: readonly string[] = []): string {
  const idx = buildIndex(src.workspace);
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
  return out.join("\n") + "\n";
}

/** Problems dp can see without a model: relationships with no real label, elements with no description, containers and components with no technology. */
export function diagramLints(d: Diagram): string[] {
  if (d.level === "code") return [];
  const out: string[] = [];
  const names = new Map(d.nodes.map((n) => [n.id, n.name]));
  for (const e of d.edges) {
    if (e.derived || e.ghost) continue;
    const t = e.description.trim();
    if (!t || t.toLowerCase() === "uses")
      out.push(`The relationship "${names.get(e.source) ?? e.source}" -> "${names.get(e.target) ?? e.target}" has ${t ? 'only the label "Uses"' : "no description"}.`);
  }
  for (const n of d.nodes) {
    if (!n.inScope) continue;
    if (!n.description?.trim()) out.push(`The ${n.kind} "${n.name}" has no description.`);
    if ((n.kind === "container" || n.kind === "component") && !n.technologies?.length) out.push(`The ${n.kind} "${n.name}" has no technology.`);
  }
  return out;
}

const MAX_LINTS = 60;

/** The lint lines of the `challenge` task: model problems that touch the diagram, then the computable checks. */
function challengeLints(env: BmoEnv, d: Diagram): string[] {
  // checkProject reads the main model, its drafts and the code mapping; another version has only its own load errors.
  let check: { errors: string[]; warnings: string[] };
  if (env.view.ref === "main") {
    // The key-code lines come with the same gate as BMO's excerpts: a closed file is never named as missing or found.
    const gate = searchGate(env);
    check = checkProject(env.project, { keyCode: "problem" in gate ? gate : { source: env.view.code, gate } });
  } else {
    check = { errors: [...env.view.src.loadErrors], warnings: [] };
  }
  const names = d.nodes.map((n) => `"${n.name}"`);
  const touches = (w: string) => names.some((n) => w.includes(n));
  const all = [...check.errors.map((e) => `Model problem: ${e}`), ...check.warnings.filter(touches).map((w) => `Warning: ${w}`), ...diagramLints(d)];
  return all.length > MAX_LINTS ? [...all.slice(0, MAX_LINTS), `(and ${all.length - MAX_LINTS} more)`] : all;
}

/** The changes of a draft against the main model it was made from: what the changes panel shows, and the same as Markdown. */
function draftChanges(env: BmoEnv, id: string): DraftChangesInput {
  const base = env.drafts.base(id);
  const draft = env.drafts.get(id);
  const cs = diffModels(base, draft, "base", { before: env.disk, after: env.drafts.code(id), planned: [...env.drafts.codePlan(id).files().keys()] });
  const info = env.drafts.info(id);
  return {
    draft: { title: info.title, ...(info.description ? { description: info.description } : {}) },
    changes: cs,
    markdown: diffMarkdown(cs, base, draft, "the main model when the draft was made", `the draft "${info.title}"`),
  };
}

/** The ask task's code excerpts use at most this many tokens (and at most the settings' and the intake's budget): one question, not a whole level. */
export const ASK_CODE_TOKENS = 24_000;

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
    codeCap?: number;
    /** Files to rank first among the code excerpts (propose-key-code: the pinned and the hinted files), before the code paths. */
    firstFiles?: string[];
    /** How the excerpts are cut (resolve-imports), from the code budget in tokens. */
    excerpts?: (budgetTokens: number) => Pick<ObjectExcerptOptions, "maxFiles" | "maxFileBytes" | "keep">;
  },
): PackExtras {
  const src = env.view.src;
  const leftOut: LeftOut[] = [];
  const out: PackExtras = { leftOut };
  // Decisions: every decision record about one of the objects, by number.
  const seen = new Set<string>();
  const decs: Decision[] = [];
  for (const id of o.ids) for (const d of decisions.decisionsAbout(src.decisions, id)) if (!d.error && !seen.has(d.id) && seen.add(d.id)) decs.push(d);
  decs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (decs.length) out.decisions = decs.map(decisionItem);
  const paths = [...new Set(o.codePaths.map((p) => trimSlashes(p.replace(/\\/g, "/"))).filter((p) => p && p !== "."))];
  const showsCode = o.sections.includes("code");
  const gate = (o.code && paths.length && showsCode) || (o.docs && (o.terms.length || o.selectedDocs?.length)) ? fileGate(env) : null;
  if (o.code && paths.length) {
    if (!showsCode) leftOut.push({ what: "code excerpts", reason: `lens: the lens "${o.lensName ?? "of this task"}" does not show code`, block: "code" });
    else if (gate && "problem" in gate) leftOut.push({ what: "code excerpts", reason: `not opened: ${gate.problem}`, block: "code" });
    else if (!env.view.code.hasRoot) leftOut.push({ what: "code excerpts", reason: `not opened: there is no code to read in ${env.view.code.label}`, block: "code" });
    else if (gate) {
      const cap = Math.min(o.codeCap ?? Infinity, gate.intake.settings.passBudgetTokens);
      // Hint paths come from the file listing, but a stored key code path may be hand-edited, or left from code paths that
      // have changed since: each is made a clean relative path first, and only a file under the element's code paths is kept
      // (a path outside the code folder or the code paths, or a folder, is left out).
      const firsts = (o.firstFiles ?? []).map(cleanRel).filter((p): p is string => !!p && pathsCover(o.codePaths, p) && env.view.code.kind(p) === "file");
      const ex = objectExcerpts(env.view.code, gate.intake, [...new Set([...firsts, ...paths])], { budgetTokens: cap, ignore: gate.ignore, own: gate.own, ...o.excerpts?.(cap) });
      // A file may have further excerpts from later lines: each is an item of its own.
      out.code = ex.entries.map((e) => (e.sent.first === undefined ? fileItem(e) : { ...fileItem(e), key: `file:${e.sent.path}:${e.sent.first}` }));
      out.codeCapTokens = cap;
      for (const l of ex.leftOut)
        leftOut.push({
          what: l.path === "(more files)" ? "more files under the code paths" : `the file ${l.path}`,
          reason: l.reason.startsWith("not opened") ? l.reason : `budget: ${l.reason.replace(/^did not fit in the budget of/, "did not fit in the code budget of")}`,
          block: "code",
          ...(l.reason.startsWith("did not fit") ? { by: "cap" as const } : {}),
        });
      for (const { sent, unsent } of ex.entries) {
        if (!unsent) continue;
        const lines = unsent.ranges.map(([from, to]) => `${from}-${to}`).join(", ");
        const reason = unsent.after ? `budget: cut after line ${unsent.after}` : "budget: its first lines did not fit in the code budget";
        leftOut.push({ what: `${sent.path}, lines ${lines}`, reason, block: "code", cut: true });
      }
    }
  }
  // Scan facts about the code paths (dp's own scan; only when the lens shows code).
  if (o.facts && paths.length && showsCode) {
    const ev = readEvidence(env.project.root);
    const under = (p: string) => paths.some((r) => p === r || p.startsWith(`${r}/`));
    const facts = (ev?.facts ?? []).filter((f) => under(f.path)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (facts.length) out.facts = facts.map((f) => factItem(f.id, factLine(f), f.path));
  }
  if (o.docs && gate && (o.terms.length || o.selectedDocs?.length)) {
    if ("problem" in gate) leftOut.push({ what: "Markdown docs", reason: `not opened: ${gate.problem}`, block: "docs" });
    else if (env.view.code.hasRoot) {
      const d = docItems(env.view.code, gate.gate, {
        terms: o.terms.slice(0, MAX_DOC_TERMS),
        // The walk does not go into them; the gate refuses them anyway (a picked doc, a link), on the real path too.
        skip: ownFolders(realLoose(env.project.root), realLoose(env.project.codeRoot)),
        ...(o.selectedDocs ? { selected: o.selectedDocs } : {}),
      });
      if (d.items.length) out.docs = d.items;
      leftOut.push(...d.leftOut);
    }
  }
  for (const id of o.fieldsOf ?? []) leftOut.push(...fieldLeftOuts(src.workspace, id, o.sections, o.lensName));
  return out;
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

/**
 * The notes, sticky notes, comment threads (and for ask the roles) of a scope, as pack items, and the threads a person
 * may still pick. `picked`: the `threads` selector, each a thread about the scope (a ModelError says which is not).
 */
function peopleExtras(env: BmoEnv, scope: PeopleScope, picked: readonly string[] = [], hidden: VisibilityRule = NO_HIDDEN): { extras: PackExtras; pickable: BmoPickableThread[] } {
  const ws = env.view.src.workspace;
  const idx = buildIndex(ws);
  const extras: PackExtras = {};
  const notes = noteItems(ws, scope.noteIds);
  if (notes.length) extras.notes = notes;
  const seen = new Set<string>();
  const stickies = [...(scope.diagram ? diagramStickyItems(ws, scope.diagram) : []), ...objectStickyItems(ws, scope.stickyOn)].filter((it) => !seen.has(it.key) && seen.add(it.key));
  if (stickies.length) extras.stickies = stickies;
  const ids = new Set(scope.threadIds);
  const exists = targetsIn(ws);
  const nameOf = targetNamesIn(ws);
  const words = (id: string) => (hidden.ids.has(id) ? "a hidden element" : objectWords(idx, id));
  const authors = env.authors ?? authorLookupFromFiles(env.project.root);
  const c = commentItems(
    threadsOf(env),
    {
      about: (t) => exists(t.target) && (t.target.type === "diagram" ? t.target.id === scope.diagram || (!!t.position && !!t.anchor && ids.has(t.anchor.id)) : ids.has(t.target.id)),
      targetText: (t) => (t.target.type === "diagram" ? `the diagram ${JSON.stringify(nameOf(t.target))} (key ${t.target.id})` : words(t.target.id)),
      placedText: (t) => (t.position ? `Placed on that diagram${t.anchor && (idx.elements.has(t.anchor.id) || idx.relationships.has(t.anchor.id)) ? `, next to ${words(t.anchor.id)}` : ""}.` : null),
    },
    authors,
    picked,
  );
  if (c.items.length) extras.comments = c.items;
  if (scope.roles) extras.roles = [rolesItem(rolesFor(env.project.root), authors.signIn)];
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

/** The pack a plan builds, or undefined when the prompt cannot be built (the preview says why). */
function packOf(task: Task<unknown>, inputs: unknown, ctx: TaskContext): ContextPack | undefined {
  try {
    return buildWithRedaction(ctx.redaction, () => task.build(inputs, ctx)).pack;
  } catch {
    return undefined;
  }
}

/**
 * The task and its inputs, assembled from the selectors and the model: the one place that decides what a prompt
 * is made of. Throws ModelError / NotFound for a missing or wrong selector. `opts.passBudgetTokens`: the settings' budget,
 * which caps the code digest and sets the size over which a run is refused (`runTokenLimit`); the pack's budget is that
 * size minus the system text. `opts.variant`: "direct" (default) or "handoff".
 */
export function planTask(env: BmoEnv, sel: Selectors, opts: PlanOptions = {}): Planned {
  // The build's redaction (Wave 25a): the person's choice and the project's own "not a secret" list (`.dp/` of the project,
  // in a hub too). Every file read and every build of this plan runs with it.
  const list = readNotSecret(env.project.root);
  const scope = new RedactionScope({ sendAsIs: sel.sendAsIs ?? null, notSecret: list.entries, notSecretProblem: list.problem });
  return withRedaction(scope, () => planIn(env, sel, opts, scope));
}

function planIn(env: BmoEnv, sel: Selectors, opts: PlanOptions, redaction: RedactionScope): Planned {
  const { passBudgetTokens } = opts;
  const variant: Variant = opts.variant ?? "direct";
  const task = getTask(sel.task) as Task<unknown>;
  const template = templateFor(sel.task, sel);
  const effect = EFFECT[sel.task];
  const maxInputTokens = passBudgetTokens === undefined ? undefined : runTokenLimit(passBudgetTokens);
  const withMax = (c: TaskContext): TaskContext => (maxInputTokens === undefined ? { ...c, redaction } : { ...c, maxInputTokens, redaction });
  const mainContext = (): TaskContext => withMax({ model: { workspace: env.project.workspace, sidecar: env.project.sidecar, decisions: env.project.decisions }, code: env.disk, variant });
  const viewContext = (): TaskContext => withMax({ model: { workspace: env.view.src.workspace, sidecar: env.view.src.sidecar, decisions: env.view.src.decisions }, code: env.view.code, variant });
  const noScope: Planned["scope"] = { diagram: null, lens: null };
  const done = (p: Omit<Planned, "template" | "pack">): Planned => {
    const pack = template.output === "text" ? packOf(p.task, p.inputs, p.context) : undefined;
    return { ...p, template, ...(pack ? { pack } : {}) };
  };
  const src = env.view.src;
  switch (sel.task) {
    case "import-level":
    case "describe-to-model":
    case "suggest-labels": {
      const req = parseHandoffRequest({
        task: sel.task,
        ...(sel.level ? { level: sel.level } : {}),
        ...(sel.container ? { container: sel.container } : {}),
        ...(sel.text !== undefined ? { text: sel.text } : {}),
      });
      const inputs = buildInputs(env.project, env.drafts, env.disk, req, passBudgetTokens === undefined ? {} : { maxDigestTokens: passBudgetTokens });
      return done({ task, inputs, context: mainContext(), effect, scope: noScope });
    }
    case "explain": {
      const given = [sel.diagram, sel.element, sel.relationship].filter((x) => x !== undefined).length;
      if (given !== 1) throw new ModelError('Say what to explain: exactly one of "diagram", "element" or "relationship".');
      const lens = lensOf(src, sel.lens);
      const sections = lens.visibleSections;
      const lensScope = { id: lens.id, name: lens.name };
      const base = { sections, lensName: lens.name, docs: true, ...(sel.docs ? { selectedDocs: sel.docs } : {}) };
      let inputs: ExplainInput;
      let diagram: Planned["scope"]["diagram"] = null;
      let pickable: BmoPickableThread[];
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
        const x = extrasFor(env, { ...base, ids: [sel.element], fieldsOf: [sel.element], codePaths: s.codePaths, terms: termsOf(src, [sel.element]), code: true, facts: true });
        const people = peopleExtras(env, { noteIds: [sel.element], stickyOn: [sel.element], threadIds: [sel.element] }, sel.threads);
        pickable = people.pickable;
        inputs = {
          of: "object",
          subject: objectText(src.workspace, src.sidecar, sel.element, sections),
          lens: { name: lens.name, sections },
          ids: [sel.element],
          extras: withAttached(env, { ...x, ...people.extras }, [sel.element], undefined, local),
        };
      } else {
        const id = sel.relationship!;
        const subject = relationshipText(src, id, sections);
        const r = relationshipSummary(buildIndex(src.workspace).relationships.get(id)!);
        const ends = [r.sourceId, r.destinationId].filter((e) => buildIndex(src.workspace).elements.has(e));
        const x = extrasFor(env, {
          ...base,
          ids: [id],
          fieldsOf: [id],
          codePaths: [...r.codePaths, ...(r.codeFrom ? [r.codeFrom] : []), ...(r.codeTo ? [r.codeTo] : [])],
          terms: termsOf(src, [id]),
          code: true,
          facts: false,
        });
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
      return done({ task, inputs, context: viewContext(), effect, scope: { diagram, lens: lensScope }, pickableThreads: pickable, ...localFields(env, local) });
    }
    case "propose-key-code": {
      for (const k of ["diagram", "relationship"] as const) if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "propose-key-code": say which element with "element".`);
      if (!sel.element) throw new ModelError('Say which element to propose key code for ("element": its ID).');
      const idx = buildIndex(src.workspace);
      if (!idx.elements.has(sel.element)) throw new ModelError(`There is no element "${sel.element}" in this version of the model.`);
      const s = elementSummary(idx, sel.element);
      if (!s.codePaths.length) throw new ModelError(`"${s.name}" has no code paths, so there is no code to propose from: map its code first.`);
      if (!env.view.code.hasRoot) throw new ModelError(`There is no code to read in ${env.view.code.label}: this version of the model has no code folder.`);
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
      return done({ task, inputs, context: viewContext(), effect, scope: noScope });
    }
    case "resolve-imports": {
      for (const k of ["diagram", "relationship"] as const) if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "resolve-imports": say which element with "element".`);
      if (!sel.element) throw new ModelError('Say which element\'s imports to ask about ("element": its ID).');
      const idx = buildIndex(src.workspace);
      if (!idx.elements.has(sel.element)) throw new ModelError(`There is no element "${sel.element}" in this version of the model.`);
      const s = elementSummary(idx, sel.element);
      if (!s.codePaths.length) throw new ModelError(`"${s.name}" has no code paths, so there are no imports to ask about: map its code first.`);
      if (!env.view.code.hasRoot) throw new ModelError(`There is no code to read in ${env.view.code.label}: this version of the model has no code folder.`);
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
        terms: [],
        sections: SECTIONS,
        lensName: null,
        code: true,
        facts: false,
        docs: false,
        excerpts: (budget) => importExcerptOptions(imports, budget),
      });
      const inputs: ResolveImportsInput = { subject: objectText(src.workspace, src.sidecar, sel.element, SECTIONS), ids: [sel.element], imports, more: all.length - imports.length, extras: x };
      return done({ task, inputs, context: viewContext(), effect, scope: noScope });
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
      return done({ task, inputs, context: viewContext(), effect, draftId: id, scope: noScope });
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
      return done({ task, inputs, context: mainContext(), effect, scope: noScope });
    }
    case "ask":
      return planAsk(env, sel, { ...(passBudgetTokens === undefined ? {} : { passBudgetTokens }), ...(maxInputTokens === undefined ? {} : { maxInputTokens }), variant, redaction });
  }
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
 */
function askElementText(src: ModelSource, id: string, sections: readonly string[]): string {
  const idx = buildIndex(src.workspace);
  const chain = parentChain(src.workspace, id);
  const out = [objectText(src.workspace, src.sidecar, id, sections).trimEnd()];
  if (chain) out.push(`Parents (outermost first): ${chain}`);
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

/**
 * The ask task: the question, the objects referred to (each with its neighbourhood), the context when none is,
 * decisions, scan facts and code excerpts of those objects (code when the lens shows it), doc sections that mention
 * them, and the earlier turns. The pack keeps each block within its share of the size limit (`maxInputTokens` minus
 * the system text): the turns kept are the newest, unbroken (from the newest turn that does not fit, every older turn
 * goes too), then the last-ranked excerpts go; the preview says what went, and the manifest names each turn left out.
 * `passBudgetTokens`: the settings' budget, which (with the intake's and ASK_CODE_TOKENS) caps the excerpts.
 */
export function planAsk(env: BmoEnv, sel: Selectors, opts: { passBudgetTokens?: number; maxInputTokens?: number; variant?: Variant; redaction?: RedactionScope } = {}): Planned {
  const L = BMO_ASK_LIMITS;
  const task = getTask("ask") as Task<unknown>;
  const { passBudgetTokens } = opts;
  const context: TaskContext = {
    model: { workspace: env.view.src.workspace, sidecar: env.view.src.sidecar, decisions: env.view.src.decisions },
    code: env.view.code,
    variant: opts.variant ?? "direct",
    ...(opts.maxInputTokens === undefined ? {} : { maxInputTokens: opts.maxInputTokens }),
    ...(opts.redaction ? { redaction: opts.redaction } : {}),
  };
  const question = (sel.text ?? "").trim();
  if (!question) throw new ModelError('Type a question ("text").');
  if (question.length > L.questionChars) throw new ModelError(`The question has ${question.length} characters; at most ${L.questionChars}. Shorten it or ask in parts.`);
  for (const k of ["element", "relationship", "container", "level"] as const) {
    if (sel[k] !== undefined) throw new ModelError(`"${k}" is not used by "ask": refer to objects with "refs".`);
  }
  const src = env.view.src;
  const lens = sel.lens ? lensOf(src, sel.lens) : ARCHITECT;
  const sections = lens.visibleSections;
  const idx = buildIndex(src.workspace);
  const refs = sel.refs ?? [];
  const objects: BmoAskInfo["objects"] = [];
  const texts: string[] = [];
  const codePaths: string[] = [];
  for (const id of refs) {
    if (idx.elements.has(id)) {
      const s = elementSummary(idx, id);
      objects.push({ id, name: s.name, kind: idx.kindOf(id) });
      texts.push(askElementText(src, id, sections));
      codePaths.push(...s.codePaths);
    } else if (idx.relationships.has(id)) {
      const s = relationshipSummary(idx.relationships.get(id)!);
      const name = (e: string) => idx.elements.get(e)?.name ?? e;
      objects.push({ id, name: `${name(s.sourceId)} → ${name(s.destinationId)}${s.description ? `: ${s.description}` : ""}`, kind: "relationship" });
      texts.push(askRelationshipText(src, id, sections));
      codePaths.push(...s.codePaths);
    } else throw new ModelError(`There is no element or relationship "${id}" in this version of the model.`);
  }
  const d = sel.diagram ? diagramFor(env, sel.diagram) : null;
  let ctxText: string | undefined;
  let kind: BmoAskInfo["context"] = "objects";
  if (!objects.length) {
    if (d) {
      ctxText = diagramText(d, { sections, showTechnology: lens.showTechnology, showDescriptions: lens.showDescriptions }, src.workspace);
      kind = "diagram";
    } else {
      ctxText = overviewText(src.workspace);
      kind = "overview";
    }
  }
  const viewing = objects.length && d ? `The person is looking at the diagram ${JSON.stringify(d.title)} (key ${d.key}).` : undefined;
  // Decisions, facts and docs are about the objects referred to; with none, about the diagram's boxes.
  const about = refs.length ? refs : d ? diagramIds(d) : [];
  const codeCap = Math.min(ASK_CODE_TOKENS, passBudgetTokens ?? Infinity);
  const extras = extrasFor(env, {
    ids: about,
    fieldsOf: refs,
    codePaths,
    terms: termsOf(
      src,
      about.filter((id) => refs.includes(id) || idx.elements.has(id)),
    ),
    sections,
    lensName: lens.name,
    code: true,
    facts: true,
    docs: true,
    codeCap,
    ...(sel.docs ? { selectedDocs: sel.docs } : {}),
  });
  if (!refs.length && d) extras.leftOut = [...(extras.leftOut ?? []), ...flowLeftOut(d)];
  // Notes, sticky notes and threads of the objects referred to; with none, of the diagram; and the roles (who can do what here).
  const peopleScope: PeopleScope = refs.length
    ? { noteIds: refs, stickyOn: refs, threadIds: refs, roles: true }
    : d
      ? { ...diagramPeople(d), roles: true }
      : { noteIds: [], stickyOn: [], threadIds: [], roles: true };
  const people = peopleExtras(env, peopleScope, sel.threads);
  Object.assign(extras, people.extras);
  // The files attached to the objects referred to (with none, to the diagram and its objects), and to what the extras hold;
  // with the file on the person's computer they picked, when they did (Wave 16b).
  const local: LocalState = sel.localFile !== undefined ? { want: sel.localFile } : {};
  Object.assign(extras, withAttached(env, extras, refs.length ? refs : peopleScope.noteIds, refs.length ? undefined : d?.key, local));
  const given = sel.history ?? [];
  const inputs: AskInput = {
    question,
    lens: { name: lens.name, sections },
    objects: texts,
    ...(ctxText !== undefined ? { context: ctxText } : {}),
    ...(viewing ? { viewing } : {}),
    history: [...given],
    extras,
  };
  const pack = packOf(task, inputs, context);
  const droppedTurns = pack ? pack.manifest.leftOut.filter((l) => l.block === "earlier-conversation").length : 0;
  const ask: BmoAskInfo = { objects, context: kind, history: { sent: given.length - droppedTurns, given: given.length }, trimmed: askTrimmed(pack, extras.leftOut ?? [], env.view.code.label) };
  return {
    task,
    template: templateFor("ask", sel),
    inputs,
    context,
    effect: EFFECT.ask,
    ask,
    ...(pack ? { pack } : {}),
    scope: { diagram: d ? { key: d.key, title: d.title } : null, lens: { id: lens.id, name: lens.name } },
    ...(sel.conversation ? { conversation: sel.conversation } : {}),
    pickableThreads: people.pickable,
    ...localFields(env, local),
  };
}

// ------------------------------------------------------------------ preview and run

/** Where a run goes: the plugged-in backend (tests), or what the settings say. `command`: the command backend's program and
 *  arguments, exactly as configured, with its timeout (Wave 25b); the preview shows it and the hash covers it. */
export interface Destination {
  provider: string | null;
  model: string | null;
  host: string | null;
  command?: { argv: string[]; timeoutSeconds: number };
}

export function destinationOf(s: BmoSettings, injected: Backend | null): Destination {
  if (injected) return { provider: injected.id, model: null, host: null };
  const cmd = effectiveCommand(s);
  // The command backend: no host (the program runs on this machine); "model" names the program for the run log.
  if (cmd) return { provider: "command", model: path.posix.basename(cmd.argv[0]!), host: null, command: cmd };
  const base = settingsBase(s);
  return { provider: s.provider ?? null, model: effectiveModel(s), host: base ? new URL(base).host : null };
}

/**
 * The hash a run must be confirmed with: the prompt's, where it goes, and the "send as it is" choice (Wave 25a, in its
 * canonical form; without one the hash is what it was before). A settings change between the preview and the run (another
 * provider, host or model) or another choice makes the hash differ, so the run is refused. The command backend's whole
 * argument list and its timeout are covered too (Wave 25b): another command, or another timeout, is another hash.
 */
export const confirmHashOf = (promptHash: string, dest: Destination, sendAsIs?: BmoSendAsIs | null): string => {
  const h = createHash("sha1")
    .update(promptHash, "utf-8")
    .update("\u0000", "utf-8")
    .update(JSON.stringify([dest.provider, dest.host, dest.model]), "utf-8");
  if (dest.command) h.update("\u0000command\u0000", "utf-8").update(JSON.stringify([dest.command.argv, dest.command.timeoutSeconds]), "utf-8");
  if (sendAsIs) h.update("\u0000sendAsIs\u0000", "utf-8").update(JSON.stringify(canonicalSendAsIs(sendAsIs)), "utf-8");
  return h.digest("hex");
};

/** The "send as it is" choice a plan was built with, or null. */
export const sendAsIsOf = (plan: Planned): BmoSendAsIs | null => plan.context.redaction?.sendAsIs ?? null;

/** The hash a plan's prompt is confirmed with: `confirmHashOf` with the plan's choice. */
export const planHashOf = (plan: Planned, promptHash: string, dest: Destination): string => confirmHashOf(promptHash, dest, sendAsIsOf(plan));

/**
 * What a built prompt of `plan` masked and let through (Wave 25a), from its redaction; refused (`BmoError` "refused", 422)
 * when an item of the "send as it is" choice is not a masked item of this prompt, or is one of a hidden path.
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
  return r;
}

/** What the preview says of the picked file: whether its text is in the prompt (its item was placed), and why not. */
function localFileShown(f: PickedFile, placed: readonly string[]): BmoLocalFileRead {
  const shown = { path: f.path, name: f.name, bytes: f.bytes, redactions: f.redactions };
  if (f.key !== null && placed.includes(f.key)) return { ...shown, sent: true };
  const why = f.key === null ? "dp could not check it for secrets" : "it does not fit in this prompt's share for attached files";
  return { ...shown, sent: false, notSent: why };
}

/** The exact prompt of a plan, the files in it and its hash. Throws BmoError (`refused`, `too-large`) when it cannot be built. */
export function previewOf(plan: Planned, s: BmoSettings, dest: Destination): BmoPreview {
  const p = preview(plan.task, plan.inputs, plan.context);
  const m = maskReportOf(plan, p);
  const choice = sendAsIsOf(plan);
  const problem = plan.context.redaction?.notSecretProblem;
  return {
    task: p.task,
    output: p.output,
    promptVersion: p.promptVersion,
    template: p.template,
    pack: p.pack.info,
    scope: plan.scope,
    hash: planHashOf(plan, p.hash, dest),
    estTokens: p.estTokens,
    maxInputTokens: plan.context.maxInputTokens ?? null,
    destination: dest,
    files: p.attachments.map((a) => ({ path: a.path, bytes: a.bytes, lines: a.lines, redactions: a.redactions })),
    redactions: p.redactions,
    system: p.system,
    user: p.user,
    // The command backend runs a program on this machine: no price applies, whatever the settings keep.
    estCost: dest.command ? null : estimateCost(s, p.estTokens),
    ...(plan.ask ? { ask: plan.ask } : {}),
    ...(plan.pickableThreads ? { pickableThreads: plan.pickableThreads } : {}),
    ...(plan.pickableLocalFiles ? { pickableLocalFiles: plan.pickableLocalFiles } : {}),
    ...(plan.localFile ? { localFile: localFileShown(plan.localFile, p.pack.placed) } : {}),
    masked: m.masked,
    sentAsIs: m.sentAsIs,
    notMasked: m.notMasked,
    ...(choice ? { sendAsIs: choice } : {}),
    ...(problem ? { notSecretProblem: problem } : {}),
  };
}

/** The answer was not usable: what is wrong, by JSON pointer, and the text to paste back to BMO. */
export class BmoInvalid extends Error {
  constructor(
    readonly errors: FieldError[],
    readonly pasteBack: string,
    readonly warnings: FieldError[] = [],
  ) {
    super(
      `The answer could not be used: ${errors.length} problem${errors.length === 1 ? "" : "s"}.${errors[0] ? ` First: ${errors[0].pointer ? `${errors[0].pointer}: ` : ""}${errors[0].message}` : ""}`,
    );
    this.name = "BmoInvalid";
  }
}

/** The run's hash is not the one that was shown: the model, the code or the inputs changed since the preview. */
export class StalePreview extends BmoError {
  constructor() {
    super("refused", "The prompt is not the one that was shown (the model, the code or the inputs changed since the preview). Look at the preview again and confirm it.");
    this.name = "StalePreview";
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
  signal?: AbortSignal;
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

function makeImportDraft(
  deps: RunDeps,
  plan: Planned,
  file: ImportFile,
  model: string | null,
): { draftId: string; report: NonNullable<ReturnType<typeof importToDraft>>["report"]; warnings: FieldError[]; checklistAdded: number } {
  const { env } = deps;
  const level = (plan.inputs as { level?: string }).level;
  const base = plan.task.id === "import-level" ? `BMO: import ${(level ?? "").toUpperCase()}` : (IMPORT_TITLE[plan.task.id] ?? "BMO import");
  // Where the answer came from is set by the server, whatever the answer says about itself.
  const stamped: ImportFile = { ...file, source: { kind: "bmo", backend: deps.backend.id, ...(model ? { model } : {}) } };
  env.project.reloadIfChanged();
  const r = importToDraft(env.drafts, stamped, {
    title: freeTitle(env.drafts, base),
    description: `Proposed by BMO (${plan.task.id}, prompt ${plan.task.promptVersion}). Review each item before accepting it.`,
    author: deps.author,
    code: env.disk,
    ...(plan.task.id === "describe-to-model" ? { sourceText: (plan.inputs as { text: string }).text } : {}),
    // Suggested labels replace the current ones (COD-02); the draft's review is the approval. Chosen here by the task, never by the file.
    ...(plan.task.id === "suggest-labels" ? { replaceDescriptions: true } : {}),
  });
  return { draftId: r.draftId, report: r.report, warnings: r.warnings, checklistAdded: r.checklistAdded };
}

/**
 * Run a plan: rebuild the prompt, refuse unless it is the one confirmed (`StalePreview`), send it to the backend,
 * check the answer and carry it out (see the file header). Throws `BmoError` (including `StalePreview`),
 * `BmoInvalid`, or a `ModelError` when carrying the answer out fails.
 */
export async function runBmo(deps: RunDeps, plan: Planned, confirmHash: string): Promise<BmoRunResult> {
  const p = preview(plan.task, plan.inputs, plan.context);
  if (!confirmHash || confirmHash !== planHashOf(plan, p.hash, deps.dest)) throw new StalePreview();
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
          ...(plan.conversation ? { conversation: plan.conversation } : {}),
          pack: { hash: p.pack.info.hash, blocks: p.pack.info.blocks, leftOut: p.pack.info.leftOut },
          promptHash: p.hash,
          provider: deps.dest.provider ?? deps.backend.id,
          model: deps.dest.model,
          host: deps.dest.host,
          who: deps.who,
          when,
          outcome,
          attachments: p.attachments.map((a) => ({ path: a.path, bytes: a.bytes })),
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

  let outcome;
  try {
    outcome = await runTask(plan.task, plan.inputs, plan.context, deps.backend, p.hash, deps.signal ? { signal: deps.signal } : {});
  } catch (e) {
    const err = asBmoError(e);
    log(err.kind, { error: err.message });
    throw err;
  }
  const usage = outcome.usage;
  const info = { usage: usage ?? null, model: outcome.model ?? deps.dest.model, estCost: usage ? estimateCost(deps.settings, usage) : null };
  const res = outcome.result;
  if (!res.ok) {
    log("invalid", { ...(usage ? { usage } : {}), error: `The answer had ${res.errors.length} problem${res.errors.length === 1 ? "" : "s"}.` });
    throw new BmoInvalid(res.errors, res.pasteBack);
  }
  try {
    let result: BmoRunResult;
    if (res.output === "text")
      result = { output: "text", text: res.text, answer: res.answer, ...(res.proposals ? { proposals: res.proposals } : {}), ...(res.imports ? { imports: res.imports } : {}), ...info };
    else if (res.output === "import-file") result = { output: "import-file", ...makeImportDraft(deps, plan, res.file, info.model), ...info };
    else {
      const id = plan.draftId!;
      const taken = deps.env.drafts.decisionNumbers(); // above main's and every open draft's numbers
      const made = deps.env.drafts.get(id).edit((_ws, _sc, decs) => {
        const did = decisions.createDecision(decs, res.decision, { taken, proposedBy: "BMO" }); // BMO filed it (status always proposed)
        const d = decs.find((x) => x.id === did)!;
        return { id: did, file: d.file, title: d.title };
      });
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

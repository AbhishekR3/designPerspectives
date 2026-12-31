/**
 * The checklist (`architecture/checklist/<itemId>.json`, REC-05): what to do, ask and confirm while a model is
 * made, from starting a project or importing a codebase to the last label.
 *
 * Like the comments (REC-01) each item is its own file next to the model (recordFiles.ts), not part of it: no
 * undo step, not diffed or merged with drafts, one list for the project whatever version is shown. Each file is
 * plain JSON with a stable layout, so it reads well in `git diff` and the team shares it through git without
 * conflicts when two people add items on different branches. Items are listed in the order they were added (by
 * time, then ID: the items added together get IDs in their order). An item file dp cannot read is listed by
 * `problems()` and never written over. The single `checklist.json` of an earlier dp is read as it is until the
 * first change, which splits it into item files (recordFiles.ts).
 *
 * An item comes from a person (who may take its words over from an answer of BMO, `source` "bmo"), from a starter list (`STARTERS`, shipped here), from the `questions` and
 * `assumptions` of an import file (`addFromImport`, called by the importer) or from the import interview (`syncInterview`:
 * the questions nobody could answer yet). A starter item may carry a rule
 * that dp checks itself (rules/checklist.ts): such an item is never ticked by hand; it shows as done while the
 * rule passes, and a person may only skip it.
 *
 * An item with `review` is a row of a design review (Wave 31, designReview.ts): a problem to look for, which a person answers with
 * a verdict and a note. Its text and what it is about are fixed when the review is made; a verdict ticks it and taking the verdict
 * back opens it. Rows are made and deleted a review at a time, "Clear done" leaves them alone, and they have a limit of their own
 * (MAX_REVIEW_ROWS), so they never take the room of other items. "Follow up" on a row makes an ordinary task, with `followUpOf`.
 *
 * What a person writes as an answer is text a person typed: `typedAnswers` gives it to the import review, where
 * a `user` note that quotes it counts as evidence (COD-03), and `answerNotes` gives it to BMO's next turn.
 * The text of a BMO question or assumption is the model's and never counts, even after a person edits it. Nothing of a design
 * review counts or reaches a prompt: neither its rows nor their follow-ups.
 *
 * A field of an item file that dp does not know (a newer dp wrote it) is kept and written back after the others, in the order it
 * was read, and is never sent by the API; so is a `review` dp cannot read, whose item is an ordinary one.
 *
 * Files changed on disk (by `git checkout`, a merge, another process) are picked up on the next read.
 */

import crypto from "node:crypto";
import path from "node:path";
import {
  ANSWER_MAX,
  CHECKLIST_KINDS,
  CHECKLIST_RULES,
  CHECKLIST_STATUSES,
  isDesignReviewVerdict,
  REVIEW_VERDICTS,
  type ChecklistItem,
  type ChecklistKind,
  type ChecklistRule,
  type ChecklistSource,
  type ChecklistStatus,
  type CommentTarget,
  type DesignReviewOfRow,
  type DesignReviewSource,
  type ObjectTarget,
  type UnreadableFile,
} from "../shared/types.js";
import { retargeter } from "./ackData.js";
import { sha1 } from "./codeFiles.js";
import { cleanTarget } from "./comments.js";
import { diagramKeyNow, ModelError, newTargets } from "./modelEdits.js";
import { NotFound } from "./project.js";
import { RecordFiles, type RecordCopy } from "./recordFiles.js";
import { isObj, present, type Obj } from "./util.js";

/** The folder of item files in `architecture/`; an earlier dp kept one `checklist.json` instead. */
export const CHECKLIST_DIR = "checklist";
export const TEXT_MAX = 500;
export const SECTION_MAX = 60;
export const NAME_MAX = 80;
/** Most items on a checklist, the rows of design reviews not counted; those have MAX_REVIEW_ROWS. */
export const MAX_ITEMS = 2000;
/** Most rows of all design reviews together. */
export const MAX_REVIEW_ROWS = 2000;
/** The section of an item a person adds without naming one. */
export const DEFAULT_SECTION = "My items";
/** The section the questions and assumptions of import files go to. */
export const BMO_SECTION = "Questions from BMO";
/** The section the questions of the import interview go to that a person answered with "I don't know". */
export const INTERVIEW_SECTION = "Import interview";
/** The section of every row of a design review, and the one of the tasks made from such rows. */
export const REVIEW_SECTION = "Design reviews";
export const FOLLOW_UP_SECTION = "Follow-ups from design reviews";
/** The section of the tasks an apply makes for elements that a draft marked Deprecated (Wave 38a). */
export const RETIRE_SECTION = "Follow-ups from drafts";

/** The error for an item that is not there. */
export const ITEM_GONE = "That checklist item no longer exists. It may have been deleted by someone else.";
const isTime = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** Two texts are the same item when they match ignoring case, spacing and a closing full stop or question mark. */
export const sameText = (a: string, b: string) =>
  squash(a)
    .toLowerCase()
    .replace(/[.?!]+$/, "") ===
  squash(b)
    .toLowerCase()
    .replace(/[.?!]+$/, "");

// ------------------------------------------------------------------ starter lists

export interface StarterItem {
  key: string;
  section: string;
  text: string;
  kind?: ChecklistKind;
  rule?: ChecklistRule;
}

export interface Starter {
  id: string;
  title: string;
  description: string;
  items: StarterItem[];
}

/** An item that two lists share has one key, so adding both lists does not repeat it. */
const SHARED: Record<string, StarterItem> = {
  people: { key: "people", section: "Scope and people", text: "Add the people who use the system, admins and support staff included.", rule: "people" },
  external: {
    key: "external",
    section: "Scope and people",
    text: "Add the systems it depends on and the ones that call it: payments, identity, email, other teams' services, partners.",
  },
  ownership: { key: "ownership", section: "Scope and people", text: "Agree which systems your team owns, which belong to other teams and which are vendors'." },
  descriptions: { key: "descriptions", section: "Detail", text: "Describe every person, system, container and component in one sentence.", rule: "descriptions" },
  technology: { key: "technology", section: "Detail", text: "Give every container and component its technology.", rule: "technology" },
  labels: { key: "labels", section: "Detail", text: 'Label every line with what flows ("Sends payment requests"), not "Uses".', rule: "labels" },
  modelErrors: { key: "model-errors", section: "Before you share it", text: "Fix the problems dP reports in the model.", rule: "model-errors" },
};

const CLEAR_SECTION = "Clear diagrams";

export const STARTERS: Starter[] = [
  {
    id: "start",
    title: "Starting a project",
    description: "What a model needs before people can rely on it, from the people who use the system to the last label.",
    items: [
      { key: "purpose", section: "Scope and people", text: "Name the system and write its purpose in one line." },
      { key: "audience", section: "Scope and people", text: "Decide who the diagrams are for, and pick or make a lens for each audience." },
      SHARED.people!,
      SHARED.external!,
      SHARED.ownership!,
      { key: "containers", section: "Structure", text: "Draw the containers of every system you own: apps, services, datastores, queues.", rule: "containers" },
      { key: "components", section: "Structure", text: "Break the containers that matter most into components." },
      { key: "code-paths", section: "Structure", text: "Map containers and components to the code folders they live in.", rule: "code-paths" },
      SHARED.descriptions!,
      SHARED.technology!,
      SHARED.labels!,
      { key: "flows", section: "Decisions and flows", text: "Model the main user journeys as flows.", rule: "flows" },
      { key: "decisions", section: "Decisions and flows", text: "Record the key decisions and why they were made.", rule: "decisions" },
      SHARED.modelErrors!,
      { key: "walkthrough", section: "Before you share it", text: "Walk through the diagrams with someone who knows the system and note what they correct." },
    ],
  },
  {
    id: "import",
    title: "Importing a codebase",
    description: "The import one level at a time: what the code cannot tell, the scan, each C4 level and its review, and what is left after.",
    items: [
      { key: "intake", section: "Before the scan", text: "Answer the intake: the system, who it is for, ownership and where it runs.", rule: "intake" },
      { key: "must-not-open", section: "Before the scan", text: "List the files and folders BMO must never open (.env, secrets, customer data)." },
      {
        key: "other-repos",
        section: "Before the scan",
        kind: "question",
        text: "Which other repositories belong to this system? The scan cannot see them, so they would look like external systems.",
      },
      { key: "known-services", section: "Before the scan", kind: "question", text: "Which third-party services and other teams' systems do you know it talks to?" },
      { key: "scan", section: "Bring it in", text: "Scan the code.", rule: "scan" },
      { key: "level-c1", section: "Bring it in", text: "Bring in the system context (C1), review it and mark it final.", rule: "level-c1" },
      { key: "level-c2", section: "Bring it in", text: "Bring in the containers (C2), review them and mark them final.", rule: "level-c2" },
      { key: "level-c3", section: "Bring it in", text: "Bring in the components (C3) one container at a time, review them and mark them final.", rule: "level-c3" },
      { key: "review", section: "Bring it in", text: "Accept, correct or reject every unverified item in the import drafts.", rule: "review" },
      { key: "bmo-questions", section: "Bring it in", text: `Answer BMO's questions and confirm or correct its assumptions (listed under "${BMO_SECTION}").` },
      { key: "unmapped", section: "After the import", text: "Map the source files that no component maps, or ignore them.", rule: "unmapped" },
      { key: "talk-through", section: "After the import", text: "Talk through the system with BMO until you're satisfied." },
      SHARED.descriptions!,
      SHARED.labels!,
      SHARED.modelErrors!,
    ],
  },
  {
    // What dp cannot check has no rule: a person says whether it holds. Most of it is what a reader who is new to the system would ask.
    id: "clear-diagrams",
    title: "Clear diagrams",
    description: "What dP cannot check for you: whether someone who is new to the system can read the diagrams.",
    items: [
      { key: "clear-type", section: CLEAR_SECTION, text: "Check that a newcomer can tell what kind of diagram each one is, and what it is about." },
      { key: "clear-descriptions", section: CLEAR_SECTION, text: 'Check that each description says what the thing does, in the words of the business, and not "business logic".' },
      { key: "clear-abbreviations", section: CLEAR_SECTION, text: "Explain every abbreviation, or make sure that everyone who reads the diagrams knows it." },
      { key: "clear-labels", section: CLEAR_SECTION, text: "Check that the label of each line fits the direction of its arrow." },
      { key: "clear-colours", section: CLEAR_SECTION, text: "Where a colour, a border or a size was set by hand, write down what it means, or make it a tag." },
      { key: "clear-order", section: CLEAR_SECTION, text: "Check that the diagrams can be read in order, from the system context down to the components." },
    ],
  },
];

export function starter(id: unknown): Starter {
  const s = STARTERS.find((x) => x.id === id);
  if (!s) throw new ModelError(`There is no starter list "${String(id)}". Lists: ${STARTERS.map((x) => x.id).join(", ")}.`);
  return s;
}

// ------------------------------------------------------------------ cleaning requests

export function cleanItemText(v: unknown): string {
  const text = typeof v === "string" ? squash(v) : "";
  if (!text) throw new ModelError("Write something first: the item is empty.");
  if (text.length > TEXT_MAX) throw new ModelError(`An item can be at most ${TEXT_MAX} characters (this one has ${text.length}). Put the details in its answer or note.`);
  return text;
}

/** An answer or note: trimmed, line breaks kept; empty means "no answer". */
export function cleanAnswer(v: unknown): string {
  if (typeof v !== "string") throw new ModelError("The answer must be text.");
  const text = v.replace(/\r\n?/g, "\n").trim();
  if (text.length > ANSWER_MAX) throw new ModelError(`An answer can be at most ${ANSWER_MAX} characters (this one has ${text.length}).`);
  return text;
}

export function cleanSection(v: unknown): string {
  if (v === undefined || v === null || v === "") return DEFAULT_SECTION;
  const s = typeof v === "string" ? squash(v) : "";
  if (!s) return DEFAULT_SECTION;
  if (s.length > SECTION_MAX) throw new ModelError(`A section name can be at most ${SECTION_MAX} characters.`);
  return s;
}

export function cleanChecklistKind(v: unknown): ChecklistKind {
  if (v === undefined) return "task";
  if (!CHECKLIST_KINDS.includes(v as ChecklistKind)) throw new ModelError(`The kind must be one of: ${CHECKLIST_KINDS.join(", ")}.`);
  return v as ChecklistKind;
}

/** Who the text of an item that a request adds comes from: typed by the person, or taken over from an answer of BMO (Wave 11). */
function cleanAddedSource(v: unknown): "person" | "bmo" {
  if (v === undefined) return "person";
  if (v !== "person" && v !== "bmo") throw new ModelError('The source of an item must be "person" or "bmo".');
  return v;
}

/**
 * A task a person added with BMO's words (Wave 11): its text was not typed by the person and it asks them nothing. It is no evidence
 * of an import and goes into no prompt, as nothing of a review does. What BMO asked when an import file was made (`addFromImport`)
 * is signed "BMO", a name no account can have.
 */
export const takenFromBmo = (i: Pick<ChecklistItem, "source" | "kind" | "author">): boolean => i.source === "bmo" && i.kind === "task" && i.author !== BMO_AUTHOR;
/** Every other item with BMO's words: what BMO asks. */
export const askedByBmo = (i: ChecklistItem): boolean => i.source === "bmo" && !takenFromBmo(i);

/** The start of `starter` of an item that an "I don't know" of the interview made. */
const FROM_INTERVIEW = "interview:";
/** What the code import put on the checklist: BMO's questions, and those of the interview nobody could answer. Their words name what the scan found. */
export const askedByImport = (i: ChecklistItem): boolean => askedByBmo(i) || i.starter?.startsWith(FROM_INTERVIEW) === true;

function cleanStatus(v: unknown): ChecklistStatus {
  if (!CHECKLIST_STATUSES.includes(v as ChecklistStatus)) throw new ModelError(`The status must be one of: ${CHECKLIST_STATUSES.join(", ")}.`);
  return v as ChecklistStatus;
}

const BMO_AUTHOR = "BMO";
const cleanName = (v: string) => squash(v).slice(0, NAME_MAX) || "Anonymous";

// ------------------------------------------------------------------ the file

/** The fields of a row's `review` that dp does not know: its own, and those of the objects in it. */
interface ReviewExtra {
  own?: Obj;
  scope?: Obj;
  draft?: Obj;
  from?: Obj;
}
/** An item as the store keeps it: with the fields of its file, and of its `review`, that dp does not know. `shown` makes the copy the API sends. */
export type StoredItem = ChecklistItem & { extra?: Obj; reviewExtra?: ReviewExtra };

/** A copy of a stored item without what the API never sends. */
function shown(i: StoredItem): ChecklistItem {
  const item = structuredClone(i);
  delete item.extra;
  delete item.reviewExtra;
  return item;
}

/** The fields only a row of a design review has. */
const ROW_FIELDS: ReadonlySet<string> = new Set(["review", "verdict", "verdictBy", "verdictAt", "comment"]);
const ITEM_FIELDS: ReadonlySet<string> = new Set([
  ...["id", "kind", "section", "text", "status", "source", "rule", "starter", "draft", "target", "followUpOf"],
  ...["answer", "answeredBy", "answeredAt", "author", "at", "doneBy", "doneAt"],
]);
const REVIEW_FIELDS: ReadonlySet<string> = new Set(["id", "scope", "draft", "from", "elements"]);
const ID_FIELDS: ReadonlySet<string> = new Set(["type", "id"]);
const DRAFT_FIELDS: ReadonlySet<string> = new Set(["id", "title"]);

/** The fields of `v` that are not `known`, in the order read; undefined when there are none. */
function unknownFields(v: Obj, known: (field: string) => boolean): Obj | undefined {
  const rest = Object.entries(v).filter(([k]) => !known(k) && k !== "__proto__");
  return rest.length ? Object.fromEntries(rest) : undefined;
}

const REVIEW_ID = /^r-[0-9a-f]{10}$/;
const ITEM_ID = /^k-[0-9a-f]{10}$/;
const THREAD_ID = /^c-[0-9a-f]{10}$/;
/** Longest ID, word or draft title of a `review`. */
const WORD_MAX = 300;
const isWord = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= WORD_MAX;

function parseScope(v: unknown): ObjectTarget | null {
  if (isObj(v) && v.type === "project") return { type: "project" };
  try {
    return cleanTarget(v);
  } catch {
    return null;
  }
}

/** The `review` of a row from a file; null when dp cannot tell which review it is, what that is about or where the text is from. */
function parseReview(v: unknown): DesignReviewOfRow | null {
  if (!isObj(v) || typeof v.id !== "string" || !REVIEW_ID.test(v.id) || !isObj(v.from)) return null;
  const scope = parseScope(v.scope);
  const { type, id } = v.from;
  if (!scope || !isWord(type) || !isWord(id)) return null;
  const review: DesignReviewOfRow = { id: v.id, scope, from: { type, id } };
  if (v.draft !== undefined && v.draft !== null) {
    // A draft dp cannot name: the review must not pass for one of the main model.
    if (!isObj(v.draft) || !isWord(v.draft.id)) return null;
    review.draft = { id: v.draft.id, title: isWord(v.draft.title) ? v.draft.title : v.draft.id };
  }
  const elements = (Array.isArray(v.elements) ? v.elements : []).filter(isWord);
  if (elements.length) review.elements = elements;
  return review;
}

/** One item from a file; null when it is not a valid item. Fields that are not valid fall back to their defaults. */
export function parseItem(v: unknown): StoredItem | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.text !== "string" || !v.text.trim() || !isTime(v.at)) return null;
  const source: ChecklistSource = v.source === "starter" || v.source === "bmo" ? v.source : "person";
  const item: StoredItem = {
    id: v.id,
    kind: CHECKLIST_KINDS.includes(v.kind as ChecklistKind) ? (v.kind as ChecklistKind) : "task",
    section: typeof v.section === "string" && v.section.trim() ? v.section.slice(0, SECTION_MAX) : DEFAULT_SECTION,
    text: v.text.slice(0, TEXT_MAX),
    status: CHECKLIST_STATUSES.includes(v.status as ChecklistStatus) ? (v.status as ChecklistStatus) : "open",
    source,
    author: typeof v.author === "string" && v.author.trim() ? v.author.slice(0, NAME_MAX) : "Anonymous",
    at: v.at,
  };
  if (typeof v.answer === "string" && v.answer.trim()) {
    item.answer = v.answer.slice(0, ANSWER_MAX);
    if (typeof v.answeredBy === "string") item.answeredBy = v.answeredBy.slice(0, NAME_MAX);
    if (isTime(v.answeredAt)) item.answeredAt = v.answeredAt;
  }
  if (isObj(v.target)) {
    try {
      item.target = cleanTarget(v.target);
    } catch {
      /* a bad target is dropped */
    }
  }
  if (CHECKLIST_RULES.includes(v.rule as ChecklistRule)) item.rule = v.rule as ChecklistRule;
  if (item.rule && item.status === "done") item.status = "open"; // a rule item is never ticked by hand
  if (item.status === "wrong" && item.kind !== "assumption") item.status = "open"; // only an assumption can be wrong
  if (typeof v.starter === "string" && v.starter) item.starter = v.starter.slice(0, 80);
  if (typeof v.draft === "string" && v.draft) item.draft = v.draft.slice(0, 200);
  if (item.status === "done") {
    if (typeof v.doneBy === "string") item.doneBy = v.doneBy.slice(0, NAME_MAX);
    if (isTime(v.doneAt)) item.doneAt = v.doneAt;
  }
  const review = parseReview(v.review);
  if (review) asRow(item, review, v);
  else if (typeof v.followUpOf === "string" && ITEM_ID.test(v.followUpOf)) item.followUpOf = v.followUpOf;
  // On an item that is no row, the fields of one are not dp's to read: kept like those it does not know.
  const extra = unknownFields(v, (k) => ITEM_FIELDS.has(k) || (review !== null && ROW_FIELDS.has(k)));
  if (extra) item.extra = extra;
  return item;
}

/** Make `item` the row that its file `v` says it is: done exactly while it has a verdict, always a task in REVIEW_SECTION, never with a rule. */
function asRow(item: StoredItem, review: DesignReviewOfRow, v: Obj): void {
  item.review = review;
  if (isObj(v.review)) {
    const rest = (o: unknown, known: ReadonlySet<string>): Obj | undefined => (isObj(o) ? unknownFields(o, (k) => known.has(k)) : undefined);
    const extra: ReviewExtra = { own: rest(v.review, REVIEW_FIELDS), scope: rest(v.review.scope, ID_FIELDS), draft: rest(v.review.draft, DRAFT_FIELDS), from: rest(v.review.from, ID_FIELDS) };
    if (Object.values(extra).some(Boolean)) item.reviewExtra = extra;
  }
  item.kind = "task";
  item.section = REVIEW_SECTION;
  for (const k of ["rule", "doneBy", "doneAt"] as const) delete item[k];
  item.status = v.status === "skipped" ? "skipped" : "open";
  if (isWord(v.verdict)) {
    item.verdict = v.verdict;
    item.status = "done";
    if (typeof v.verdictBy === "string") item.verdictBy = v.verdictBy.slice(0, NAME_MAX);
    if (isTime(v.verdictAt)) item.verdictAt = v.verdictAt;
  }
  if (typeof v.comment === "string" && THREAD_ID.test(v.comment)) item.comment = v.comment;
}

/** The `review` of a row as it is written. */
function reviewData(r: DesignReviewOfRow, extra: ReviewExtra = {}): Obj {
  const o: Obj = { id: r.id, scope: { ...(r.scope.type === "project" ? { type: "project" } : { type: r.scope.type, id: r.scope.id }), ...extra.scope } };
  if (r.draft) o.draft = { id: r.draft.id, title: r.draft.title, ...extra.draft };
  o.from = { type: r.from.type, id: r.from.id, ...extra.from };
  if (r.elements?.length) o.elements = r.elements;
  return Object.assign(o, extra.own);
}

/** Keys in a fixed order, optional fields left out when empty; then the fields dp does not know, as they were read. */
function itemData(i: StoredItem): Obj {
  const o: Obj = { id: i.id, kind: i.kind, section: i.section, text: i.text, status: i.status, source: i.source };
  if (i.rule) o.rule = i.rule;
  if (i.starter) o.starter = i.starter;
  if (i.draft) o.draft = i.draft;
  if (i.target) o.target = { type: i.target.type, id: i.target.id };
  if (i.review) o.review = reviewData(i.review, i.reviewExtra);
  if (i.verdict) {
    o.verdict = i.verdict;
    if (i.verdictBy) o.verdictBy = i.verdictBy;
    if (i.verdictAt) o.verdictAt = i.verdictAt;
  }
  if (i.comment) o.comment = i.comment;
  if (i.followUpOf) o.followUpOf = i.followUpOf;
  if (i.answer) {
    o.answer = i.answer;
    if (i.answeredBy) o.answeredBy = i.answeredBy;
    if (i.answeredAt) o.answeredAt = i.answeredAt;
  }
  Object.assign(o, { author: i.author, at: i.at });
  if (i.status === "done") {
    if (i.doneBy) o.doneBy = i.doneBy;
    if (i.doneAt) o.doneAt = i.doneAt;
  }
  return Object.assign(o, i.extra);
}

/**
 * Each starter key's place in one order that keeps the order of every starter list (the lists share some items,
 * so a key's index in one list would not do). Built once: each key goes as early as the keys before it in every
 * list allow.
 */
const STARTER_RANK: ReadonlyMap<string, number> = (() => {
  const before = new Map<string, Set<string>>();
  for (const s of STARTERS) {
    s.items.forEach((x, n) => {
      if (!before.has(x.key)) before.set(x.key, new Set());
      if (n) before.get(x.key)!.add(s.items[n - 1]!.key);
    });
  }
  const keys = [...before.keys()];
  const rank = new Map<string, number>();
  while (rank.size < keys.length) {
    const next = keys.find((k) => !rank.has(k) && [...before.get(k)!].every((p) => rank.has(p))) ?? keys.find((k) => !rank.has(k))!;
    rank.set(next, rank.size);
  }
  return rank;
})();
const KIND_RANK: Record<ChecklistKind, number> = { question: 0, assumption: 1, task: 2 };
const starterRank = (i: ChecklistItem): number => (i.starter !== undefined ? (STARTER_RANK.get(i.starter) ?? Infinity) : Infinity);

/**
 * Items in the order they were added: by time, then by ID (the items added together get IDs in their order).
 * Before the ID: starter items in the order of their lists, then the rest; BMO's questions before its assumptions
 * (and both before tasks). Those keys matter only for items added at the same time with IDs not made in order
 * (the single file of an earlier dp gave random IDs). A total order, so a list always sorts the same way.
 */
function byAdded(a: ChecklistItem, b: ChecklistItem): number {
  const t = Date.parse(a.at) - Date.parse(b.at);
  if (t) return t;
  const ra = starterRank(a);
  const rb = starterRank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  const k = KIND_RANK[a.kind] - KIND_RANK[b.kind];
  if (k) return k;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface ItemPatch {
  text?: unknown;
  kind?: unknown;
  section?: unknown;
  status?: unknown;
  answer?: unknown;
  /** A target, or null to take it away. */
  target?: unknown;
  /** Rows of a design review only: one of REVIEW_VERDICTS, or null to take the verdict back. */
  verdict?: unknown;
}

/** The error for a design review that has no rows. */
export const REVIEW_GONE = "That design review no longer exists. It may have been deleted by someone else.";

/** A row of a design review to be made (`addReview`); its text is dp's own, never a request's. */
export interface NewReviewRow {
  text: string;
  from: { type: DesignReviewSource; id: string };
  target?: CommentTarget;
  /** The elements the text names. */
  elements?: readonly string[];
}

export class ChecklistStore {
  private readonly files: RecordFiles<StoredItem>;
  private readonly now: () => number;

  /** `dir`: the folder of item files (`checklistPath`). `readOnly`: never write, and read an earlier dp's single file as it is. */
  constructor(
    readonly dir: string,
    opts: { now?: () => number; readOnly?: boolean } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.files = new RecordFiles<StoredItem>({
      dir,
      prefix: "k",
      legacyKey: "items",
      noun: "checklist items",
      unit: "item",
      parse: parseItem,
      data: itemData,
      idOf: (i) => i.id,
      atOf: (i) => i.at,
      readOnly: opts.readOnly,
    });
    this.files.load();
  }

  private time(): string {
    return new Date(this.now()).toISOString();
  }

  /** The rows of design reviews. */
  private rows(): StoredItem[] {
    return this.files.records().filter((i) => i.review);
  }

  /** How many other items there are, those that could not be read included. */
  private others(): number {
    return this.files.count() - this.rows().length;
  }

  private room(n = 1): void {
    if (this.others() + n > MAX_ITEMS) throw new ModelError(`The checklist can hold at most ${MAX_ITEMS} items beside its design reviews. Delete the done and skipped ones first.`);
  }

  list(): ChecklistItem[] {
    this.files.load();
    return this.files.records().sort(byAdded).map(shown);
  }

  /** The items that have nothing to do with a design review: no row (one with a `review` dp cannot read included) and no follow-up. */
  outsideReviews(): ChecklistItem[] {
    this.files.load();
    const items = this.files.records().filter((i) => !i.review && i.followUpOf === undefined && i.extra?.review === undefined);
    return items.sort(byAdded).map(shown);
  }

  /** BMO's questions and assumptions, in the order of the list: the cards of the guided import ask them (COD-17). */
  fromBmo(): ChecklistItem[] {
    this.files.load();
    const items = this.files.records().filter((i) => askedByBmo(i) && (i.kind === "question" || i.kind === "assumption"));
    return items.sort(byAdded).map(shown);
  }

  /** The item files that could not be read (shown by the API; dp does not write over them). */
  problems(): UnreadableFile[] {
    this.files.load();
    return this.files.problems();
  }

  get(id: string): ChecklistItem | undefined {
    this.files.load();
    const i = this.files.find(id);
    return i ? shown(i) : undefined;
  }

  /** The row `id` of a design review; an error for an item that is gone or that is no row. */
  row(id: string): ChecklistItem & { review: DesignReviewOfRow } {
    const i = shown(this.need(id));
    if (!i.review) throw new ModelError("Only a row of a design review can be followed up or turned into a comment.");
    return { ...i, review: i.review };
  }

  /**
   * A copy of item `id` to change, from one read of the folder. Refused (by the file's name) when its file could
   * not be read or every write is blocked; else a "not found" error when there is no such item.
   */
  private need(id: string): StoredItem {
    this.files.load();
    this.files.refuse(id);
    const i = this.files.find(id);
    if (!i) throw new NotFound(ITEM_GONE);
    return structuredClone(i);
  }

  /** An item a person adds. `source` "bmo": a task whose text is BMO's. */
  add(p: { text: unknown; kind?: unknown; section?: unknown; target?: unknown; source?: unknown; author: string }): ChecklistItem {
    this.files.load();
    this.files.refuse();
    this.room();
    const at = this.time();
    const item: ChecklistItem = {
      id: "",
      kind: cleanChecklistKind(p.kind),
      section: cleanSection(p.section),
      text: cleanItemText(p.text),
      status: "open",
      source: cleanAddedSource(p.source),
      author: cleanName(p.author),
      at,
    };
    if (item.source === "bmo" && item.kind !== "task") throw new ModelError("Only a task can be added with BMO's words.");
    if (p.target !== undefined && p.target !== null) item.target = cleanTarget(p.target);
    item.id = this.files.freshIds(1, at)[0]!;
    this.files.put(item);
    return structuredClone(item);
  }

  /** Add the items of a starter list that are not on the checklist yet (by key). Returns how many were added. */
  addStarter(id: unknown, author: string): number {
    this.files.load();
    this.files.refuse();
    const s = starter(id);
    const have = new Set(
      this.files
        .records()
        .map((i) => i.starter)
        .filter(Boolean),
    );
    const fresh = s.items.filter((x) => !have.has(x.key));
    this.room(fresh.length);
    const at = this.time();
    const ids = this.files.freshIds(fresh.length, at);
    fresh.forEach((x, n) => {
      const item: ChecklistItem = {
        id: ids[n]!,
        kind: x.kind ?? "task",
        section: x.section,
        text: x.text,
        status: "open",
        source: "starter",
        starter: x.key,
        author: cleanName(author),
        at,
      };
      if (x.rule) item.rule = x.rule;
      this.files.put(item);
    });
    return fresh.length;
  }

  /**
   * Interview questions nobody could answer (COD-17): an open question per key, in dp's own words with the names the scan found, under "Import interview".
   * `source` is "starter" and `starter` is `interview:<16 hex digits of the sha1 of the card's ID>`: an older dp knows that source
   * and never counts its text as typed by a person. A key that is there in any status is not added again; `gone` removes the
   * item of a key only while it is open with nothing written on it. Throws when the checklist cannot be written or is full.
   */
  syncInterview(add: readonly { key: string; text: string; target?: CommentTarget }[], gone: readonly string[], author: string): { added: number; removed: number } {
    if (!add.length && !gone.length) return { added: 0, removed: 0 };
    this.files.load();
    this.files.refuse();
    const starterOf = (key: string) => `${FROM_INTERVIEW}${sha1(key).slice(0, 16)}`;
    const leaves = new Set(gone.map(starterOf));
    const old = this.files.records().filter((i) => i.starter !== undefined && leaves.has(i.starter) && i.status === "open" && !i.answer);
    const oldIds = new Set(old.map((i) => i.id));
    const have = new Set(
      this.files
        .records()
        .filter((i) => !oldIds.has(i.id))
        .map((i) => i.starter),
    );
    const at = this.time();
    // Everything is made before anything is written: a target or a text that is not valid, or a full checklist, changes nothing.
    const fresh: Omit<ChecklistItem, "id">[] = [];
    for (const q of add) {
      const starter = starterOf(q.key);
      if (have.has(starter)) continue;
      have.add(starter);
      fresh.push({
        kind: "question",
        section: INTERVIEW_SECTION,
        text: cleanItemText(q.text.slice(0, TEXT_MAX)),
        status: "open",
        source: "starter",
        starter,
        ...(q.target ? { target: cleanTarget(q.target) } : {}),
        author: cleanName(author),
        at,
      });
    }
    if (fresh.length) this.room(fresh.length - old.length);
    for (const i of old) this.files.delete(i.id);
    const ids = this.files.freshIds(fresh.length, at);
    fresh.forEach((item, n) => this.files.put({ id: ids[n]!, ...item }));
    return { added: fresh.length, removed: old.length };
  }

  /**
   * The questions and assumptions of an import file, as open items under BMO_SECTION. A text that is already on
   * the checklist (same words, see `sameText`) is not added again. Returns how many were added; never throws for
   * the cap (an import must not fail because the checklist is full): what does not fit is left out. `draftId` null: BMO answered
   * for the cards of the guided import, and no draft was made.
   */
  addFromImport(draftId: string | null, questions: readonly string[], assumptions: readonly string[]): number {
    this.files.load();
    this.files.refuse();
    const at = this.time();
    // A row of a design review is no question of BMO's, whatever its words.
    const texts = this.files.records().flatMap((i) => (i.review ? [] : [i.text]));
    let room = MAX_ITEMS - this.others();
    const take: { kind: ChecklistKind; text: string }[] = [];
    const pick = (kind: ChecklistKind, list: readonly string[]) => {
      for (const raw of list) {
        const text = squash(raw).slice(0, TEXT_MAX);
        if (!text || room <= 0) continue;
        if (texts.some((t) => sameText(t, text))) continue;
        texts.push(text);
        take.push({ kind, text });
        room--;
      }
    };
    pick("question", questions);
    pick("assumption", assumptions);
    const ids = this.files.freshIds(take.length, at);
    const draft = draftId === null ? {} : { draft: draftId };
    take.forEach(({ kind, text }, n) => this.files.put({ id: ids[n]!, kind, section: BMO_SECTION, text, status: "open", source: "bmo", ...draft, author: BMO_AUTHOR, at }));
    return take.length;
  }

  /** Change what a person wrote on `next`; an empty answer takes it away. */
  private setAnswer(next: StoredItem, v: unknown, by: string): void {
    const answer = cleanAnswer(v);
    if (answer === (next.answer ?? "")) return;
    if (answer) {
      next.answer = answer;
      next.answeredBy = cleanName(by);
      next.answeredAt = this.time();
    } else for (const k of ["answer", "answeredBy", "answeredAt"] as const) delete next[k];
  }

  /** Change an item. `by`: the person (recorded when ticking or answering). A row of a design review takes a verdict, a note and a skip only. */
  update(id: string, patch: ItemPatch, by: string): ChecklistItem {
    const next = this.need(id);
    if (next.review) {
      this.updateRow(next, patch, by);
      this.files.put(next);
      return shown(next);
    }
    if (patch.verdict !== undefined) throw new ModelError("Only a row of a design review has a verdict.");
    if (patch.text !== undefined) next.text = cleanItemText(patch.text);
    if (patch.kind !== undefined) {
      const kind = cleanChecklistKind(patch.kind);
      // As a question it would pass for one that BMO asks.
      if (takenFromBmo(next) && kind !== "task") throw new ModelError("A task with BMO's words stays a task.");
      next.kind = kind;
    }
    if (patch.section !== undefined) next.section = cleanSection(patch.section);
    if (patch.target !== undefined) {
      if (patch.target === null) delete next.target;
      else next.target = cleanTarget(patch.target);
    }
    if (patch.answer !== undefined) this.setAnswer(next, patch.answer, by);
    if (patch.status !== undefined) {
      const status = cleanStatus(patch.status);
      if (status === "done" && next.rule) throw new ModelError("dP ticks this item itself while the model passes its check. Skip it if it does not apply.");
      if (status === "wrong" && next.kind !== "assumption") throw new ModelError("Only an assumption can be marked wrong.");
      if (status !== next.status) {
        next.status = status;
        if (status === "done") {
          next.doneBy = cleanName(by);
          next.doneAt = this.time();
        } else {
          delete next.doneBy;
          delete next.doneAt;
        }
      }
    }
    if (next.status === "wrong" && next.kind !== "assumption") throw new ModelError("Only an assumption can be marked wrong. Change its status first.");
    this.files.put(next);
    return shown(next);
  }

  /** The changes a row of a design review takes: a verdict (null takes it back), a note, and "skipped" or "open", which both take the verdict away. */
  private updateRow(row: StoredItem, patch: ItemPatch, by: string): void {
    const { verdict } = patch;
    if ([patch.text, patch.kind, patch.section, patch.target].some((v) => v !== undefined)) {
      throw new ModelError("The text of a row of a design review and what it is about are fixed. Answer it with a verdict and a note, or skip it.");
    }
    if (patch.answer !== undefined) this.setAnswer(row, patch.answer, by);
    if (verdict !== undefined && verdict !== null) {
      if (!isDesignReviewVerdict(verdict)) throw new ModelError(`The verdict must be one of: ${REVIEW_VERDICTS.join(", ")}; or null to take it back.`);
      if (patch.status !== undefined) throw new ModelError("A verdict answers the row: send no status with it.");
      if (verdict === row.verdict) return;
      row.verdict = verdict;
      row.verdictBy = cleanName(by);
      row.verdictAt = this.time();
      row.status = "done";
      return;
    }
    const status = patch.status === undefined ? undefined : cleanStatus(patch.status);
    if (status === "done") throw new ModelError("Answer the row with a verdict: that ticks it.");
    if (status === "wrong") throw new ModelError("Only an assumption can be marked wrong.");
    if (status === undefined && verdict === undefined) return;
    for (const k of ["verdict", "verdictBy", "verdictAt"] as const) delete row[k];
    row.status = status ?? (row.status === "skipped" ? "skipped" : "open");
  }

  remove(id: string): void {
    if (this.need(id).review) throw new ModelError("A row of a design review is deleted with its review. Skip it if it does not apply.");
    this.files.delete(id);
  }

  /** Delete the items `pick` chooses from the list (in order, as `list()` gives it), from one read of the folder; returns how many went. Not in that list: the rows of design reviews, and items with a `review` dp cannot read (a newer dp's rows). */
  removeMany(pick: (items: ChecklistItem[]) => readonly string[]): number {
    this.files.load();
    this.files.refuse();
    const items = this.files
      .records()
      .filter((i) => !i.review && i.extra?.review === undefined)
      .sort(byAdded);
    const have = new Set(items.map((i) => i.id));
    let n = 0;
    for (const id of new Set(pick(items.map(shown)))) {
      if (!have.has(id)) continue;
      this.files.delete(id);
      n++;
    }
    return n;
  }

  // ---- design reviews (Wave 31)

  /** Start a design review: one open item per row, all or none. `draft`: the draft that is reviewed; without one, the main model. `inPart`: the person does not see every row there is, so a refusal counts none. Returns the rows. */
  addReview(rows: readonly NewReviewRow[], meta: { scope: ObjectTarget; draft?: { id: string; title: string }; author: string; inPart?: boolean }): ChecklistItem[] {
    this.files.load();
    this.files.refuse();
    if (!rows.length) throw new ModelError("A design review needs at least one row.");
    const there = this.rows();
    if (there.length + rows.length > MAX_REVIEW_ROWS) {
      throw new ModelError(
        `All design reviews together can have at most ${MAX_REVIEW_ROWS} rows${meta.inPart ? "" : `: there are ${there.length}, and this one has ${rows.length}`}. Delete a review you no longer need, or choose fewer rows.`,
      );
    }
    const at = this.time();
    const ids = this.files.freshIds(rows.length, at);
    const used = new Set(there.map((i) => i.review?.id));
    let id: string;
    do id = `r-${crypto.randomBytes(5).toString("hex")}`;
    while (used.has(id));
    const { draft } = meta;
    const scope: ObjectTarget = meta.scope.type === "project" ? { type: "project" } : cleanTarget(meta.scope);
    const items = rows.map((r, n): StoredItem => {
      const review: DesignReviewOfRow = { id, scope, from: { ...r.from } };
      if (draft) review.draft = { id: draft.id, title: draft.title.slice(0, WORD_MAX) || draft.id };
      if (r.elements?.length) review.elements = [...r.elements];
      return {
        id: ids[n]!, // freshIds gives as many as asked for
        kind: "task",
        section: REVIEW_SECTION,
        text: cleanItemText(r.text),
        status: "open",
        source: "starter",
        ...(r.target ? { target: cleanTarget(r.target) } : {}),
        review,
        author: cleanName(meta.author),
        at,
      };
    });
    this.files.putAll(items);
    return items.map(shown);
  }

  /** Delete the rows of a design review; the comments and the follow-ups made from them stay. Returns how many went. */
  removeReview(id: string): number {
    this.files.load();
    this.files.refuse();
    const rows = this.rows().filter((i) => i.review?.id === id);
    if (!rows.length) throw new NotFound(REVIEW_GONE);
    for (const r of rows) this.files.delete(r.id);
    return rows.length;
  }

  /** An ordinary open task made from a row: about what the row is about, else about what the review is. Refused while the last one is still open. */
  followUp(rowId: string, text: unknown, author: string): ChecklistItem {
    const row = this.row(rowId);
    const open = this.files.records().find((i) => i.followUpOf === rowId && i.status === "open");
    if (open) throw new ModelError(`This row has a follow-up that is still open: "${open.text}". Tick or delete that one first.`);
    this.room();
    const { scope } = row.review;
    const target = row.target ?? (scope.type === "project" ? undefined : scope);
    const at = this.time();
    const item: StoredItem = {
      id: "",
      kind: "task",
      section: FOLLOW_UP_SECTION,
      text: cleanItemText(text),
      status: "open",
      source: "starter",
      ...(target ? { target } : {}),
      followUpOf: rowId,
      author: cleanName(author),
      at,
    };
    item.id = this.files.freshIds(1, at)[0]!; // freshIds gives as many as asked for
    this.files.put(item);
    return shown(item);
  }

  /**
   * The rows of design reviews about the draft `draftId` follow what got a new name there, old to new: the numbers of decisions that
   * rows are about, and the IDs of objects that a review or a row is about, that its text names, or that the finding it was made from
   * is about. The tasks made from those rows follow too. Returns how many rows and tasks changed.
   */
  followNewNames(draftId: string, numbers: ReadonlyMap<string, string>, ids: ReadonlyMap<string, string>): number {
    this.files.load();
    const now = (id: string): string => ids.get(id) ?? id;
    const at = <T extends { type: string; id?: string }>(t: T): T => {
      if (t.id === undefined) return t;
      if (t.type === "element" || t.type === "relationship") return { ...t, id: now(t.id) };
      return t.type === "diagram" ? { ...t, id: diagramKeyNow(t.id, ids) } : t;
    };
    let changed = 0;
    const put = (was: ChecklistItem, next: ChecklistItem): void => {
      if (JSON.stringify(next) === JSON.stringify(was)) return;
      this.files.put(next);
      changed++;
    };
    const rows = this.rows().filter((r) => r.review?.draft?.id === draftId);
    const finding = retargeter(rows.some((r) => r.review?.from.type === "finding") ? newTargets(ids) : []);
    for (const row of rows) {
      const next = structuredClone(row);
      const { scope, from, elements } = row.review!;
      const id = from.type === "decision" ? (numbers.get(from.id) ?? from.id) : from.type === "finding" ? finding(from.id) : from.id;
      next.review = { ...row.review!, scope: at(scope), from: { ...from, id } };
      if (elements) next.review.elements = elements.map(now);
      if (row.target) next.target = at(row.target);
      put(row, next);
    }
    const ofDraft = new Set(rows.map((r) => r.id));
    for (const task of this.files.records()) if (task.followUpOf && ofDraft.has(task.followUpOf) && task.target) put(task, { ...structuredClone(task), target: at(task.target) });
    return changed;
  }

  /**
   * The task "Retire <name>" about an element that a draft marked Deprecated, made by the apply of that draft. Not an item a person
   * added: its words are dp's, and no import takes them for something a person typed (`typedAnswers`). Returns its ID.
   */
  retire(elementId: string, name: string, author: string): string {
    this.files.load();
    this.files.refuse();
    this.room();
    const at = this.time();
    const item: StoredItem = {
      id: this.files.freshIds(1, at)[0]!, // freshIds gives as many as asked for
      kind: "task",
      section: RETIRE_SECTION,
      text: cleanItemText(squash(`Retire ${name}`).slice(0, TEXT_MAX)),
      status: "open",
      source: "starter",
      target: cleanTarget({ type: "element", id: elementId }),
      author: cleanName(author),
      at,
    };
    this.files.put(item);
    return item.id;
  }

  /** Item `id` as its file is, for `compare` and `putBack`. Undefined when there is none. */
  copyOf(id: string): RecordCopy | undefined {
    this.files.loadOne(id);
    return this.files.copyOf(id);
  }

  /** Whether the file of a copied item holds what it held: "changed" also for one that cannot be read, "gone" when it was deleted. */
  compare({ id, data }: RecordCopy): "same" | "changed" | "gone" {
    const now = this.copyOf(id);
    if (now) return now.data.equals(data) ? "same" : "changed";
    return present(path.join(this.dir, `${id}.json`)) ? "changed" : "gone";
  }

  /** Bring back a deleted item as it was. False when something with its ID is there again: that stays. No limit applies: it was there before. */
  putBack(copy: RecordCopy): boolean {
    this.files.loadOne(copy.id);
    return this.files.putBack(copy);
  }

  /** Write on a row which comment thread it was turned into. */
  linkComment(rowId: string, threadId: string): ChecklistItem {
    const row = this.need(rowId);
    if (!row.review) throw new ModelError("Only a row of a design review can be turned into a comment.");
    row.comment = threadId;
    this.files.put(row);
    return shown(row);
  }
}

/** Where a project keeps its checklist (a folder, one file per item). */
export const checklistPath = (root: string): string => path.join(root, "architecture", CHECKLIST_DIR);

/** A project's checklist, to read only: nothing is written (an earlier dp's single file is read as it is, not split). */
const readStore = (root: string): ChecklistStore => new ChecklistStore(checklistPath(root), { readOnly: true });
const readItems = (root: string): ChecklistItem[] => readStore(root).list();

/** The IDs of the drafts that design reviews are about: a new draft takes none of them, so an old review is never about a new draft. */
export const reviewedDrafts = (root: string): Set<string> => new Set(readItems(root).flatMap((i) => (i.review?.draft ? [i.review.draft.id] : [])));

/** The IDs of a checklist's assumptions marked wrong (decisions that cite one need a look). */
export const wrongIds = (items: readonly ChecklistItem[]): Set<string> => new Set(items.filter((i) => i.kind === "assumption" && i.status === "wrong").map((i) => i.id));

/** The same for a project, read without writing anything. */
export const wrongAssumptionIds = (root: string): Set<string> => wrongIds(readItems(root));

/** The items whose words and answers an import may use: nothing of a design review, and no task that was added with BMO's words. */
const forImport = (root: string): ChecklistItem[] =>
  readStore(root)
    .outsideReviews()
    .filter((i) => !takenFromBmo(i));

/** The answers people wrote on a project's checklist (for the import review's `user` notes, COD-03). */
export function typedAnswers(root: string): string[] {
  return forImport(root)
    .flatMap((i) => [i.answer ?? "", i.source === "person" ? i.text : ""])
    .filter(Boolean);
}

/**
 * The answered items as notes for BMO's next turn: the item (labelled as such) and what the person answered. Nothing of a design
 * review. Not those of the interview: their questions hold names from the repository (a folder's path), also of a folder that was closed since, and the
 * prompt takes what stands here as said by the person. The item's own text is a JSON string: BMO wrote it from the repository, and a
 * quote in it must not end it and go on as the person's words. `quote` makes that string: a prompt masks the text first, since a
 * value whose quote is escaped is not found after. `closed`: whether a text names a path that is closed now. A question of BMO's that
 * does stays on the checklist, for a person to answer, and is only counted here (`leftOut`), with its answer.
 */
export function answerNotes(
  root: string,
  quote: (text: string) => string = JSON.stringify,
  closed: (text: string) => boolean = () => false,
): { notes: { id: string | null; text: string }[]; leftOut: number } {
  const items = forImport(root);
  const label: Record<ChecklistKind, string> = { task: "Note on the checklist item", question: "Answer to the question", assumption: "Correction of the assumption" };
  const notes: { id: string | null; text: string }[] = [];
  let leftOut = 0;
  for (const i of items) {
    if (i.starter?.startsWith(FROM_INTERVIEW)) continue;
    const id = i.target && i.target.type !== "diagram" ? i.target.id : null;
    const item = quote(i.text);
    const add = (text: string): void => {
      if (i.source === "bmo" && closed(i.text)) leftOut++;
      else notes.push({ id, text });
    };
    if (i.answer) add(`${label[i.kind]} ${item}: ${i.answer}`);
    // Not typed by the person, so never evidence; still worth telling BMO so it neither asks again nor doubts it.
    else if (i.kind === "assumption" && i.status === "done") add(`The person confirmed the assumption ${item}.`);
    else if (i.kind === "assumption" && i.status === "wrong") add(`The person marked the assumption ${item} as wrong: it does not hold.`);
    else if (i.kind === "question" && i.status === "skipped") add(`The person does not know the answer to ${item}; do not ask it again.`);
  }
  return { notes, leftOut };
}

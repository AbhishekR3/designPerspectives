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
 * An item comes from a person, from a starter list (`STARTERS`, shipped here), from the `questions` and
 * `assumptions` of an import file (`addFromImport`, called by the importer) or from the import interview (`syncInterview`:
 * the questions nobody could answer yet). A starter item may carry a rule
 * that dp checks itself (rules/checklist.ts): such an item is never ticked by hand; it shows as done while the
 * rule passes, and a person may only skip it.
 *
 * What a person writes as an answer is text a person typed: `typedAnswers` gives it to the import review, where
 * a `user` note that quotes it counts as evidence (COD-03), and `answerNotes` gives it to BMO's next turn.
 * The text of a BMO question or assumption is the model's and never counts, even after a person edits it.
 *
 * Files changed on disk (by `git checkout`, a merge, another process) are picked up on the next read.
 */

import path from "node:path";
import {
  ANSWER_MAX,
  CHECKLIST_KINDS,
  CHECKLIST_RULES,
  CHECKLIST_STATUSES,
  type ChecklistItem,
  type ChecklistKind,
  type ChecklistRule,
  type ChecklistSource,
  type ChecklistStatus,
  type CommentTarget,
  type UnreadableFile,
} from "../shared/types.js";
import { sha1 } from "./codeFiles.js";
import { cleanTarget } from "./comments.js";
import { ModelError } from "./modelEdits.js";
import { NotFound } from "./project.js";
import { RecordFiles } from "./recordFiles.js";
import { isObj, type Obj } from "./util.js";

/** The folder of item files in `architecture/`; an earlier dp kept one `checklist.json` instead. */
export const CHECKLIST_DIR = "checklist";
export const TEXT_MAX = 500;
export const SECTION_MAX = 60;
export const NAME_MAX = 80;
export const MAX_ITEMS = 2000;
/** The section of an item a person adds without naming one. */
export const DEFAULT_SECTION = "My items";
/** The section the questions and assumptions of import files go to. */
export const BMO_SECTION = "Questions from BMO";
/** The section the questions of the import interview go to that a person answered with "I don't know". */
export const INTERVIEW_SECTION = "Import interview";

const GONE = "That checklist item no longer exists. It may have been deleted by someone else.";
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

/** Items shared by both lists keep one key, so adding both lists does not repeat them. */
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
  modelErrors: { key: "model-errors", section: "Before you share it", text: "Fix the problems dp reports in the model.", rule: "model-errors" },
};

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
      SHARED.descriptions!,
      SHARED.labels!,
      SHARED.modelErrors!,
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

function cleanStatus(v: unknown): ChecklistStatus {
  if (!CHECKLIST_STATUSES.includes(v as ChecklistStatus)) throw new ModelError(`The status must be one of: ${CHECKLIST_STATUSES.join(", ")}.`);
  return v as ChecklistStatus;
}

const cleanName = (v: string) => squash(v).slice(0, NAME_MAX) || "Anonymous";

// ------------------------------------------------------------------ the file

/** One item from a file; null when it is not a valid item. Fields that are not valid fall back to their defaults. */
export function parseItem(v: unknown): ChecklistItem | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.text !== "string" || !v.text.trim() || !isTime(v.at)) return null;
  const source: ChecklistSource = v.source === "starter" || v.source === "bmo" ? v.source : "person";
  const item: ChecklistItem = {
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
  return item;
}

/** Keys in a fixed order, optional fields left out when empty. */
function itemData(i: ChecklistItem): Obj {
  const o: Obj = { id: i.id, kind: i.kind, section: i.section, text: i.text, status: i.status, source: i.source };
  if (i.rule) o.rule = i.rule;
  if (i.starter) o.starter = i.starter;
  if (i.draft) o.draft = i.draft;
  if (i.target) o.target = { type: i.target.type, id: i.target.id };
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
  return o;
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
}

export class ChecklistStore {
  private readonly files: RecordFiles<ChecklistItem>;
  private readonly now: () => number;

  /** `dir`: the folder of item files (`checklistPath`). `readOnly`: never write, and read an earlier dp's single file as it is. */
  constructor(
    readonly dir: string,
    opts: { now?: () => number; readOnly?: boolean } = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.files = new RecordFiles<ChecklistItem>({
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

  private room(n = 1): void {
    if (this.files.count() + n > MAX_ITEMS) throw new ModelError(`The checklist can hold at most ${MAX_ITEMS} items. Delete the done and skipped ones first.`);
  }

  list(): ChecklistItem[] {
    this.files.load();
    return structuredClone(this.files.records().sort(byAdded));
  }

  /** BMO's questions and assumptions, in the order of the list: the cards of the guided import ask them (COD-17). */
  fromBmo(): ChecklistItem[] {
    this.files.load();
    const items = this.files.records().filter((i) => i.source === "bmo" && (i.kind === "question" || i.kind === "assumption"));
    return structuredClone(items.sort(byAdded));
  }

  /** The item files that could not be read (shown by the API; dp does not write over them). */
  problems(): UnreadableFile[] {
    this.files.load();
    return this.files.problems();
  }

  get(id: string): ChecklistItem | undefined {
    this.files.load();
    const i = this.files.find(id);
    return i ? structuredClone(i) : undefined;
  }

  /**
   * A copy of item `id` to change, from one read of the folder. Refused (by the file's name) when its file could
   * not be read or every write is blocked; else a "not found" error when there is no such item.
   */
  private need(id: string): ChecklistItem {
    this.files.load();
    this.files.refuse(id);
    const i = this.files.find(id);
    if (!i) throw new NotFound(GONE);
    return structuredClone(i);
  }

  /** An item a person adds. */
  add(p: { text: unknown; kind?: unknown; section?: unknown; target?: unknown; author: string }): ChecklistItem {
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
      source: "person",
      author: cleanName(p.author),
      at,
    };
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
    const texts = this.files.records().map((i) => i.text);
    let room = MAX_ITEMS - this.files.count();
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
    take.forEach(({ kind, text }, n) => this.files.put({ id: ids[n]!, kind, section: BMO_SECTION, text, status: "open", source: "bmo", ...draft, author: "BMO", at }));
    return take.length;
  }

  /** Change an item. `by`: the person (recorded when ticking or answering). */
  update(id: string, patch: ItemPatch, by: string): ChecklistItem {
    const next = this.need(id);
    if (patch.text !== undefined) next.text = cleanItemText(patch.text);
    if (patch.kind !== undefined) next.kind = cleanChecklistKind(patch.kind);
    if (patch.section !== undefined) next.section = cleanSection(patch.section);
    if (patch.target !== undefined) {
      if (patch.target === null) delete next.target;
      else next.target = cleanTarget(patch.target);
    }
    if (patch.answer !== undefined) {
      const answer = cleanAnswer(patch.answer);
      if (answer !== (next.answer ?? "")) {
        if (answer) {
          next.answer = answer;
          next.answeredBy = cleanName(by);
          next.answeredAt = this.time();
        } else {
          delete next.answer;
          delete next.answeredBy;
          delete next.answeredAt;
        }
      }
    }
    if (patch.status !== undefined) {
      const status = cleanStatus(patch.status);
      if (status === "done" && next.rule) throw new ModelError("dp ticks this item itself while the model passes its check. Skip it if it does not apply.");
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
    return structuredClone(next);
  }

  remove(id: string): void {
    this.need(id);
    this.files.delete(id);
  }

  /** Delete the items `pick` chooses from the list (in order, as `list()` gives it), from one read of the folder; returns how many went. */
  removeMany(pick: (items: ChecklistItem[]) => readonly string[]): number {
    this.files.load();
    this.files.refuse();
    const items = this.files.records().sort(byAdded);
    const have = new Set(items.map((i) => i.id));
    let n = 0;
    for (const id of new Set(pick(structuredClone(items)))) {
      if (!have.has(id)) continue;
      this.files.delete(id);
      n++;
    }
    return n;
  }
}

/** Where a project keeps its checklist (a folder, one file per item). */
export const checklistPath = (root: string): string => path.join(root, "architecture", CHECKLIST_DIR);

/** A project's items, read without writing anything (an earlier dp's single file is read as it is, not split). */
const readItems = (root: string): ChecklistItem[] => new ChecklistStore(checklistPath(root), { readOnly: true }).list();

/** The IDs of a checklist's assumptions marked wrong (decisions that cite one need a look). */
export const wrongIds = (items: readonly ChecklistItem[]): Set<string> => new Set(items.filter((i) => i.kind === "assumption" && i.status === "wrong").map((i) => i.id));

/** The same for a project, read without writing anything. */
export const wrongAssumptionIds = (root: string): Set<string> => wrongIds(readItems(root));

/** The answers people wrote on a project's checklist (for the import review's `user` notes, COD-03). */
export function typedAnswers(root: string): string[] {
  return readItems(root)
    .flatMap((i) => [i.answer ?? "", i.source === "person" ? i.text : ""])
    .filter(Boolean);
}

/** The start of `starter` of an item that an "I don't know" of the interview made. */
const FROM_INTERVIEW = "interview:";

/**
 * The answered items as notes for BMO's next turn: the item (labelled as such) and what the person answered. Not those of the
 * interview: their questions hold names from the repository (a folder's path), also of a folder that was closed since, and the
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
  const items = readItems(root);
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

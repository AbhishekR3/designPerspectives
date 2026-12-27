/**
 * Notices (REC-01, CAN-11, Wave 34): what changed for one person since they last looked, computed per request from what is on
 * disk. The server stores nothing about who read what: the browser keeps what it has seen and compares the `sig` of each notice.
 *
 * `NOTICE_SOURCES` is the list of kinds, in the order state notices are listed; a later wave adds its source at the end. Each
 * source turns the plain-data `NoticeInput` into notices, one per subject. `computeNotices` is pure: the same input gives the
 * same notices (it reads no clock; `now` is a parameter). `projectNotices` gathers the input from a project's stores, from the
 * main model only: never a draft's decisions or checklist.
 *
 * For a person whose role has a "Cannot see" list (Wave 19, SEC-04) the input holds only what they see: main without the hidden parts, the
 * name of a comment's target from there or from a draft as they see it, their items of the checklist, and the drafts as the caller's list
 * has them. A thread about something else is told as every other place tells it (HIDDEN_TARGET), whether that is hidden or gone.
 *
 * Imports only core and shared code (no server and no assistant code).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { askedByBmo, wrongIds } from "./checklist.js";
import { targetNamesIn, targetsIn, type CommentStore } from "./comments.js";
import type { ContractNews } from "./contractNews.js";
import { decisionSummary } from "./decisions.js";
import { parseKey } from "./diagrams.js";
import type { Drafts } from "./drafts.js";
import { buildIndex, getProps, OWNER_KEY, type Index } from "./modelEdits.js";
import type { Project } from "./project.js";
import type { SeenPlaces } from "./seenPlaces.js";
import { lineBreaksAsSpaces } from "./util.js";
import type { Workspace } from "./workspace.js";
import { decisionFlags, isoDay } from "../shared/decisionAlerts.js";
import { HIDDEN_TARGET } from "../shared/hidingWords.js";
import { shownOwner, type OwnerElement } from "../shared/owner.js";
import type { ChecklistItem, CommentTarget, CommentThread, DecisionSummary, DraftInfo, Notice, NoticeKind } from "../shared/types.js";

/** Most event notices a list holds. State notices are never capped. */
export const NOTICE_EVENT_CAP = 100;
/** Longest excerpt of a thread's text in a notice, in characters. */
const EXCERPT_MAX = 60;

/** A thread with when its file last changed (ms): when it reached this folder, a `git pull` included. Null when not known. */
export interface NoticeThread {
  thread: CommentThread;
  modifiedAt: number | null;
}

/** Everything the notices of one person in one project are computed from. Plain data. */
export interface NoticeInput {
  threads: NoticeThread[];
  /** The main model. */
  workspace: Workspace;
  drafts: DraftInfo[];
  /** What tells one base of a draft from the next (a hash of the base copy, `Drafts.baseKey`: it changes when the draft is rebased); "" when not known. */
  baseKey: (draftId: string) => string;
  /** The name of what a thread is about, from the first open draft (in ID order) that has it; null when none does. Looked up lazily. */
  draftName: (target: CommentTarget) => string | null;
  /** Main's decisions, with `assumptionsWrong` filled. */
  decisions: DecisionSummary[];
  /** YYYY-MM-DD, for the decisions' dates. */
  today: string;
  checklist: ChecklistItem[];
  /** The open findings about contracts of main that changed, as the person sees them; left out: none. */
  contracts?: ContractNews[];
  /** The names this person writes under (the signed-in name; with sign-in off, the typed name and the git name). */
  me: string[];
  signedIn: boolean;
  /** What stands for a target that neither main nor a draft has. */
  unknown?: string;
  /** Event notices at or before this time (ms) are left out. */
  since: number | null;
  /** The server's time (ms). */
  now: number;
}

export interface NoticeSource {
  kind: NoticeKind;
  collect(input: NoticeInput): Notice[];
}

// ----------------------------------------------------------------------------------------------- helpers

const norm = (name: string): string => name.trim().toLowerCase();
const nameSet = (names: readonly string[]): Set<string> => new Set(names.map(norm).filter(Boolean));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const isoOf = (ms: number): string => new Date(ms).toISOString();

/**
 * The model as the notices read it, built once per workspace object (an index, which a model with duplicate IDs cannot give).
 * `inMain`: the target is in this workspace (main's, or a draft's for `draftName`).
 */
interface Lookups {
  idx: Index | null;
  inMain: (t: CommentTarget) => boolean;
  nameIn: (t: CommentTarget) => string;
}
const lookups = new WeakMap<Workspace, Lookups>();
function lookupsOf(ws: Workspace): Lookups {
  let l = lookups.get(ws);
  if (l) return l;
  try {
    l = { idx: buildIndex(ws), inMain: targetsIn(ws), nameIn: targetNamesIn(ws) };
  } catch {
    // Duplicate IDs in the model: already an error elsewhere. Nothing is then known about owners or names.
    l = { idx: null, inMain: () => false, nameIn: (t) => t.id };
  }
  lookups.set(ws, l);
  return l;
}

/** The element a diagram key names (context-, containers-, components-, code-), when it is one; a connector's key names a relationship. */
function elementOfDiagram(idx: Index, key: string): string | null {
  const ref = parseKey(key);
  if (!ref || ref.scope === null) return null;
  return idx.elements.has(ref.scope) ? ref.scope : null;
}

/** The owner an element shows (MOD-18): its own, else the nearest ancestor's. Only the element and its ancestors are read. */
function ownerOfElement(idx: Index, id: string): string {
  const byId = new Map<string, OwnerElement>();
  const seen = new Set<string>();
  let at: string | null = id;
  while (at && !seen.has(at)) {
    seen.add(at);
    const el = idx.elements.get(at);
    if (!el) break;
    const parentId: string | null = idx.parentOf(at);
    byId.set(at, { id: at, name: el.name, owner: getProps(el)[OWNER_KEY] ?? "", parentId });
    at = parentId;
  }
  return shownOwner(byId, id).owner;
}

/** The owner of what a thread is about: an element's, a diagram's element's. A relationship, and the other diagrams, have none. */
function targetOwner(idx: Index | null, t: CommentTarget): string {
  if (!idx) return "";
  if (t.type === "element") return ownerOfElement(idx, t.id);
  if (t.type === "diagram") {
    const el = elementOfDiagram(idx, t.id);
    return el ? ownerOfElement(idx, el) : "";
  }
  return "";
}

// ----------------------------------------------------------------------------------------------- comments

interface Counted {
  author: string;
  at: number;
}

/**
 * The comments in this thread that are new to `me`: those by others after my last comment (all of theirs when I wrote none).
 * `others`: every comment by others in the thread. It only grows when someone else writes, so it is the notice's `sig`: the
 * count of new ones starts again after each reply of mine, and would not show a new reply as new.
 */
function countedComments(t: CommentThread, me: ReadonlySet<string>): { counted: Counted[]; firstCounted: boolean; others: number } {
  const all: Counted[] = [{ author: t.author, at: Date.parse(t.at) }, ...t.replies.map((r) => ({ author: r.author, at: Date.parse(r.at) }))];
  let last = -1;
  let others = 0;
  all.forEach((c, i) => {
    if (me.has(norm(c.author))) last = i;
    else others++;
  });
  const counted = all.slice(last + 1).filter((c) => !me.has(norm(c.author)));
  return { counted, firstCounted: last < 0, others };
}

/** "A", "A and B", "A, B and 1 other", "A, B and N others". Newest counted comment first, then by name. */
function whoText(counted: Counted[]): string {
  const newest = new Map<string, Counted>();
  for (const c of counted) {
    const key = norm(c.author);
    const old = newest.get(key);
    if (!old || c.at > old.at) newest.set(key, c);
  }
  const names = [...newest.values()].sort((a, b) => b.at - a.at || byText(a.author, b.author)).map((c) => c.author.trim());
  const [a, b] = names;
  if (a === undefined) return "Someone";
  if (b === undefined) return a;
  if (names.length === 2) return `${a} and ${b}`;
  return `${a}, ${b} and ${plural(names.length - 2, "other", "others")}`;
}

function excerptOf(text: string): string {
  const flat = lineBreaksAsSpaces(text);
  if (flat.length <= EXCERPT_MAX) return flat;
  // Never cut a character in two (a high surrogate left at the end).
  const end = flat.charCodeAt(EXCERPT_MAX - 1) >= 0xd800 && flat.charCodeAt(EXCERPT_MAX - 1) <= 0xdbff ? EXCERPT_MAX - 1 : EXCERPT_MAX;
  return `${flat.slice(0, end)}…`;
}

/** The latest of the times that are numbers (a loop: a thread file read from git may hold any number of replies). */
function latest(times: Iterable<number>): number {
  let max = Number.NEGATIVE_INFINITY;
  for (const t of times) if (!Number.isNaN(t) && t > max) max = t;
  return max;
}

const aOrAn = (kind: string): string => `${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind}`;

/**
 * The line of a comment notice. A thread new to me: who started it (alone, or with only their own replies), else who
 * replied to whose thread; the count is of its comments. A thread I wrote in: who replied since my last comment, counted.
 */
function commentText(t: CommentThread, counted: Counted[], firstCounted: boolean, target: string): string {
  const excerpt = excerptOf(t.text);
  const starter = t.author.trim();
  if (!firstCounted) return `${whoText(counted)} replied to "${excerpt}" on ${target}${counted.length > 1 ? ` (${counted.length} replies)` : ""}`;
  const comments = counted.length > 1 ? ` (${counted.length} comments)` : "";
  const repliers = counted.slice(1).filter((c) => norm(c.author) !== norm(t.author));
  if (!repliers.length) return `${starter} started ${aOrAn(t.kind)} about ${target}: "${excerpt}"${comments}`;
  return `${whoText(repliers)} replied to ${aOrAn(t.kind)} by ${starter} about ${target}: "${excerpt}"${comments}`;
}

const commentSource: NoticeSource = {
  kind: "comment",
  collect(input) {
    const me = nameSet(input.me);
    const { idx, inMain, nameIn } = lookupsOf(input.workspace);
    const out: Notice[] = [];
    for (const { thread: t, modifiedAt } of input.threads) {
      if (input.signedIn) {
        const mine = me.has(norm(t.author)) || t.replies.some((r) => me.has(norm(r.author)));
        if (!mine && !me.has(norm(targetOwner(idx, t.target)))) continue;
      }
      const { counted, firstCounted, others } = countedComments(t, me);
      if (!counted.length) continue;
      const newest = latest([...counted.map((c) => c.at), modifiedAt ?? Number.NEGATIVE_INFINITY]);
      if (!Number.isFinite(newest)) continue;
      // Leave an event that is not wanted out before its text is built (a draft is only read for a thread that is listed).
      if (input.since !== null && newest <= input.since) continue;
      const target = inMain(t.target) ? nameIn(t.target) : (input.draftName(t.target) ?? input.unknown ?? "an object not in the main model");
      const text = commentText(t, counted, firstCounted, target);
      out.push({ subject: `comment:${t.id}`, kind: "comment", at: isoOf(newest), sig: String(others), change: "count", text, target: { type: "thread", id: t.id } });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------------------------- drafts

const draftChangedSource: NoticeSource = {
  kind: "draft-changed",
  collect(input) {
    if (!input.signedIn) return [];
    const me = nameSet(input.me);
    const out: Notice[] = [];
    for (const d of input.drafts) {
      if (!d.author || !me.has(norm(d.author)) || !d.changed || me.has(norm(d.changed.by))) continue;
      const at = isoOf(Date.parse(d.changed.at));
      out.push({ subject: `draft-changed:${d.id}`, kind: "draft-changed", at, sig: at, change: "time", text: `${d.changed.by} changed your draft "${d.title}".`, target: { type: "draft", id: d.id } });
    }
    return out;
  },
};

const draftBehindSource: NoticeSource = {
  kind: "draft-behind",
  collect(input) {
    const me = nameSet(input.me);
    const out: Notice[] = [];
    for (const d of input.drafts) {
      if (d.behind <= 0) continue;
      if (input.signedIn && !(d.author && me.has(norm(d.author)))) continue;
      const text = `${input.signedIn ? "Your" : "The"} draft "${d.title}" is ${plural(d.behind, "change", "changes")} behind the main model.`;
      // One subject per base: after a rebase (a partial apply) the draft starts again from 0, and falling behind is new again.
      const base = input.baseKey(d.id);
      out.push({ subject: `draft-behind:${d.id}${base ? `@${base}` : ""}`, kind: "draft-behind", at: null, sig: String(d.behind), change: "count", text, target: { type: "draft", id: d.id } });
    }
    return out;
  },
};

// ----------------------------------------------------------------------------------------------- decisions and BMO

const decisionSource: NoticeSource = {
  kind: "decision",
  collect(input) {
    const out: Notice[] = [];
    for (const d of input.decisions) {
      const flags = decisionFlags(d, input.today);
      if (!flags.length) continue;
      // JSON, so no text can run one part into the next.
      const sig = JSON.stringify([flags.map((f) => `${f.kind}=${f.text}`), [...d.assumptionsWrong].sort(byText)]);
      out.push({
        subject: `decision:${d.id}`,
        kind: "decision",
        at: null,
        sig,
        change: "text",
        text: `Decision "${d.title}" needs a look: ${flags.map((f) => f.text).join("; ")}.`,
        target: { type: "decision", id: d.id },
      });
    }
    return out;
  },
};

const bmoSource: NoticeSource = {
  kind: "bmo",
  collect(input) {
    // The same rule as the checklist's `fromBmo`: items BMO asked that are still open. The count only, never the text.
    const open = input.checklist.filter((i) => askedByBmo(i) && i.status === "open" && !i.review);
    if (!open.length) return [];
    const newest = latest(open.map((i) => Date.parse(i.at)));
    if (!Number.isFinite(newest)) return [];
    const at = isoOf(newest);
    const n = open.length;
    return [
      { subject: "bmo", kind: "bmo", at, sig: at, change: "time", text: `${plural(n, "question", "questions")} from BMO ${n === 1 ? "waits" : "wait"} for an answer.`, target: { type: "checklist" } },
    ];
  },
};

// ----------------------------------------------------------------------------------------------- contracts

/**
 * A contract that changed for somebody who uses it (Wave 13): a state, held until it is marked as checked or acknowledged. For the
 * shown owner of the element that uses it, and for everybody where that part has no owner. The finding's ID names what the contract
 * says now, so another change is news again, also after a dismiss.
 */
const contractSource: NoticeSource = {
  kind: "contract",
  collect(input) {
    const me = nameSet(input.me);
    const { idx } = lookupsOf(input.workspace);
    const isMine = (elementId: string): boolean => {
      const owner = norm(idx ? ownerOfElement(idx, elementId) : "");
      return !owner || me.has(owner);
    };
    return (input.contracts ?? [])
      .filter((c) => !input.signedIn || c.consumers.some(isMine))
      .map((c) => ({ subject: `contract:${c.id}`, kind: "contract", at: null, sig: c.id, change: "text", text: `${lineBreaksAsSpaces(c.title)}.`, target: { type: "finding", id: c.id } }));
  },
};

/** The kinds of notice, in the order state notices are listed. Later waves add their sources at the end. */
export const NOTICE_SOURCES: readonly NoticeSource[] = [commentSource, draftChangedSource, draftBehindSource, decisionSource, bmoSource, contractSource];

// ----------------------------------------------------------------------------------------------- assembly

/**
 * The notices of one person: events (`at` set) newest first, at most NOTICE_EVENT_CAP, then the state notices (`at` null) in
 * source order and by subject. `total`: the events before the cap. Events at or before `since` are left out.
 */
export function computeNotices(input: NoticeInput): { notices: Notice[]; total: number } {
  const events: Notice[] = [];
  const states: Notice[] = [];
  for (const source of NOTICE_SOURCES) {
    const found = source.collect(input);
    const own: Notice[] = [];
    // Loops, not push(...list): a source may give more notices than a call can take arguments.
    for (const n of found) {
      if (n.at === null) own.push(n);
      else if (input.since === null || Date.parse(n.at) > input.since) events.push(n);
    }
    own.sort((a, b) => byText(a.subject, b.subject));
    for (const n of own) states.push(n);
  }
  events.sort((a, b) => byText(b.at ?? "", a.at ?? "") || byText(a.subject, b.subject));
  return { notices: [...events.slice(0, NOTICE_EVENT_CAP), ...states], total: events.length };
}

export interface ProjectNoticeOptions {
  project: Project;
  drafts: Drafts;
  /** The thread store of the project (read only). */
  comments: CommentStore;
  /** The project's checklist items. */
  checklist: ChecklistItem[];
  me: string[];
  signedIn: boolean;
  /** Event notices at or before this time (ms) are left out. */
  since: number | null;
  /** The server's time (ms). */
  now: number;
  /** What a person with a rule sees of the project; left out: everything. `checklist` is of what they see then too. */
  places?: SeenPlaces;
  /** What gives the contracts that changed (contractNews.ts): the caller has the gate their files are read through. Left out: none are told of. */
  contracts?: () => ContractNews[];
  /** The IDs of the assumptions marked wrong; left out: those of `checklist`. A decision needs a look for one the person does not see too, as `GET /api/state` says. */
  wrong?: ReadonlySet<string>;
}

/** Gather the input from the stores and compute. Main only: a draft's decisions and checklist never count. */
export function projectNotices(o: ProjectNoticeOptions): { notices: Notice[]; total: number } {
  const { project, drafts, comments, places } = o;
  const wrong = o.wrong ?? wrongIds(o.checklist);
  const draftLooks = new Map<string, Lookups | null>();
  let draftIds: string[] | null = null;
  const draftName = (t: CommentTarget): string | null => {
    draftIds ??= drafts.ids();
    for (const id of draftIds) {
      let look = draftLooks.get(id);
      if (look === undefined) {
        try {
          const p = drafts.get(id);
          p.reloadIfChanged(); // a draft changed on disk since it was last read
          look = lookupsOf(p.workspace); // kept with the workspace: built again only when the draft changes
        } catch {
          look = null; // a draft that cannot be read (already reported elsewhere)
        }
        draftLooks.set(id, look);
      }
      if (look?.inMain(t)) return look.nameIn(t);
    }
    return null;
  };
  // One look at the folder for all threads and their file times (not one per thread).
  const threads = comments.listWithTimes();
  const main = places?.main ?? project;
  const person = o.signedIn ? (o.me[0] ?? null) : null;
  return computeNotices({
    threads,
    workspace: main.workspace,
    drafts: drafts.list(places?.sight, person),
    baseKey: (id) => drafts.baseKey(drafts.named(id, places?.sight ?? null, person)),
    draftName: places ? (t) => places.nameOf(t) : draftName,
    ...(places ? { unknown: HIDDEN_TARGET } : {}),
    decisions: main.decisions.map((d) => decisionSummary(d, wrong)),
    today: isoDay(new Date(o.now)),
    checklist: o.checklist,
    contracts: o.contracts?.() ?? [],
    me: o.me,
    signedIn: o.signedIn,
    since: o.since,
    now: o.now,
  });
}

/** The key a browser keeps "seen" notices under for a project: the first 16 hex characters of the SHA-256 of its real folder path. */
export function noticeScope(root: string): string {
  let real: string;
  try {
    real = fs.realpathSync.native(root);
  } catch {
    real = path.resolve(root);
  }
  return crypto.createHash("sha256").update(real).digest("hex").slice(0, 16);
}

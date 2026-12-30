/** Browser preferences kept in localStorage (lens, sidebar and panel widths, sidebar and panel open, Add list open). */
import { exportMeta } from "./exportMode";
import type { NoticeChange, NoticeKey } from "./types";
/** The lens used to be remembered once per browser; it is now remembered per project (`lensKey`), and this key is only read as a fallback. */
export const LENS_KEY = "dp.lens";
/**
 * The key of the lens remembered for the project in `root` (the folder the model is served from).
 * With sign-in the signed-in name is part of the key: each person has their own remembered lens, and a first
 * sign-in starts in the default lens of the person's role.
 */
export const lensKey = (root: string, user?: string | null) => `${LENS_KEY}:${root || (exportMeta() ? `export:${exportMeta()!.project}` : "")}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** The key of "Only files on a line to another element" for one code diagram (like `lensKey`: per project and signed-in name). */
export const linkedFilesKey = (root: string, user: string | null | undefined, diagram: string) =>
  `dp.codeLinkedOnly:${root || (exportMeta() ? `export:${exportMeta()!.project}` : "")}${user ? `:user:${user.toLowerCase()}` : ""}:${diagram}`;

/** The key of the recent model versions of the project in `root` (like `lensKey`: per project, and per signed-in name). */
export const recentVersionsKey = (root: string, user?: string | null) =>
  `dp.recentVersions:${root || (exportMeta() ? `export:${exportMeta()!.project}` : "")}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** The key of the last apply that this browser was told cannot be undone any more (`LostApply.at`; like `lensKey`: per project and signed-in name). */
export const lostApplyKey = (root: string, user?: string | null) => `dp.lostApply:${root}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** A model version opened before: the model shown (`m`) and what it was compared with (`c`), if anything. */
export interface RecentVersion {
  m: string;
  c?: string;
}
export const RECENT_MAX = 5;
const validModel = (m: unknown): m is string => typeof m === "string" && (m === "main" || (/^(draft|ref):./.test(m) && m.length < 300));
const validCompare = (c: unknown): c is string => typeof c === "string" && (c === "base" || c === "main" || (/^(draft|ref):./.test(c) && c.length < 300));

/** The recent versions from the stored text: bad entries are dropped, at most 5 kept. Never throws. */
export function readRecent(raw: string | null): RecentVersion[] {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: RecentVersion[] = [];
  for (const x of data) {
    if (!x || typeof x !== "object" || Array.isArray(x)) continue;
    const { m, c } = x as { m?: unknown; c?: unknown };
    if (!validModel(m)) continue;
    if (c !== undefined && !validCompare(c)) continue;
    // A version compared with itself is no comparison.
    out.push(c === undefined || c === m ? { m } : { m, c });
  }
  return out.slice(0, RECENT_MAX);
}

/** The entry first, any earlier entry for the same version and comparison removed, at most 5. Plain main with no comparison is never added. */
export function addRecent(list: readonly RecentVersion[], entry: RecentVersion): RecentVersion[] {
  if (entry.m === "main" && !entry.c) return list.slice(0, RECENT_MAX);
  const same = (a: RecentVersion) => a.m === entry.m && (a.c ?? null) === (entry.c ?? null);
  return [entry.c === undefined ? { m: entry.m } : { m: entry.m, c: entry.c }, ...list.filter((a) => !same(a))].slice(0, RECENT_MAX);
}

/** The words for a recent version. `draftName(id)` gives a draft's name, or null when the draft is gone (then there is no label). */
export function recentLabel(r: RecentVersion, draftName: (id: string) => string | null): string | null {
  const name = (ref: string) => (ref.startsWith("draft:") ? draftName(ref.slice("draft:".length)) : null);
  const draft = name(r.m);
  if (r.m.startsWith("draft:") && draft === null) return null;
  const other = r.c?.startsWith("draft:") ? name(r.c) : null;
  if (r.c?.startsWith("draft:") && other === null) return null;
  const compared = other !== null ? `draft ${other}` : r.c?.startsWith("ref:") ? `Git: ${r.c.slice(4)}` : null;
  if (r.m === "main") return compared ? `Main compared with ${compared}` : null;
  if (draft !== null) return r.c === "main" ? `Draft ${draft} compared with main` : compared ? `Draft ${draft} compared with ${compared}` : `Draft: ${draft}`;
  const ref = r.m.slice(4);
  return r.c === "main" ? `Git: ${ref} compared with main` : compared ? `Git: ${ref} compared with ${compared}` : `Git: ${ref} (read-only)`;
}

// ---------------------------------------------------------------- the diagrams opened last (CAN-14)

/**
 * The key of the diagrams opened last in the project with `scope` (`NoticeList.scope`, `ProjectCard.noticeScope`: the home page knows a
 * project by nothing else that stays the same); per signed-in name like `lensKey`.
 */
export const recentDiagramsKey = (scope: string, user?: string | null): string => `dp.recentDiagrams:${scope}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** A diagram or a flow of the main model that was shown: its key, never its title, and when (milliseconds), to put the projects of a hub in one order. */
export interface RecentDiagram {
  key: string;
  at: number;
}
export const RECENT_DIAGRAMS_MAX = 8;

/** The diagrams from the stored text, newest first: bad entries and second ones of a key are dropped, at most 8 kept. Never throws. */
export function readRecentDiagrams(raw: string | null): RecentDiagram[] {
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: RecentDiagram[] = [];
  const have = new Set<string>();
  for (const x of data as unknown[]) {
    if (!x || typeof x !== "object") continue;
    const { key, at } = x as { key?: unknown; at?: unknown };
    if (typeof key !== "string" || !key || key.length > 300 || typeof at !== "number" || !Number.isFinite(at) || have.has(key)) continue;
    have.add(key);
    out.push({ key, at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, RECENT_DIAGRAMS_MAX);
}

/** `key` was shown at `at`: it comes first. One that is not there any more (`there`) goes, so that it takes no place. */
export function addRecentDiagram(list: readonly RecentDiagram[], key: string, at: number, there: (key: string) => boolean): RecentDiagram[] {
  // A clock that was set back does not put it behind the others.
  const newest = list.reduce((max, d) => Math.max(max, d.at), 0);
  return [{ key, at: Math.max(at, newest + 1) }, ...list.filter((d) => d.key !== key && there(d.key))].slice(0, RECENT_DIAGRAMS_MAX);
}

export const loadRecentDiagrams = (key: string): RecentDiagram[] => readRecentDiagrams(storage.get(key));
/** Read again before each change, so that two tabs keep what the other one wrote. Nothing happens where the browser stores nothing. */
export function changeRecentDiagrams(key: string, change: (list: RecentDiagram[]) => RecentDiagram[]): void {
  const next = change(loadRecentDiagrams(key));
  if (next.length) storage.set(key, JSON.stringify(next));
  else storage.remove(key);
}

// ---------------------------------------------------------------- notices: what this browser has seen (Wave 34)

/** The key of the "seen" record of the project with `scope` (the server's hash of its folder); per signed-in name like `lensKey`. */
export const noticeSeenKey = (scope: string, user: string | null): string => `dp.notices:${scope}${user ? `:user:${user.toLowerCase()}` : ""}`;

/**
 * What this browser has seen of one project's notices. `opened`: when the panel was last opened (the server's time);
 * `cleared`: events up to then were cleared; `seen`: the `sig` last seen per subject; `dismissed`: the `sig` at the time of a dismiss.
 */
export type NoticeSeen = { v: 1; opened: string | null; cleared: string | null; seen: Record<string, string>; dismissed: Record<string, string> };

export const NOTICE_MAP_MAX = 500;

const isoOrNull = (x: unknown): string | null => (typeof x === "string" && x.length < 64 && !Number.isNaN(Date.parse(x)) ? x : null);
const cleanMap = (x: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!x || typeof x !== "object" || Array.isArray(x)) return out;
  for (const [k, v] of Object.entries(x)) if (typeof v === "string") out[k] = v;
  return capMap(out);
};
/** At most NOTICE_MAP_MAX entries: the earliest set (first in order) go. */
function capMap(m: Record<string, string>): Record<string, string> {
  const keys = Object.keys(m);
  if (keys.length <= NOTICE_MAP_MAX) return m;
  const out: Record<string, string> = {};
  for (const k of keys.slice(keys.length - NOTICE_MAP_MAX)) out[k] = m[k]!;
  return out;
}

/** The record from its stored text: bad shapes give null, bad parts are cleaned. Never throws. */
export function readNoticeSeen(raw: string | null): NoticeSeen | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1) return null;
  return { v: 1, opened: isoOrNull(d.opened), cleared: isoOrNull(d.cleared), seen: cleanMap(d.seen), dismissed: cleanMap(d.dismissed) };
}
export const loadNoticeSeen = (key: string): NoticeSeen | null => readNoticeSeen(storage.get(key));
export const saveNoticeSeen = (key: string, rec: NoticeSeen): void => storage.set(key, JSON.stringify(rec));

/** Whether `sig` is a newer state than `prev`, in the way the notice's `change` says. A value that does not parse counts as changed when different. */
export function isNewerSig(change: NoticeChange, sig: string, prev: string): boolean {
  if (change === "count") {
    const a = Number(sig);
    const b = Number(prev);
    if (!Number.isNaN(a) && !Number.isNaN(b)) return a > b;
  } else if (change === "time") {
    const a = Date.parse(sig);
    const b = Date.parse(prev);
    if (!Number.isNaN(a) && !Number.isNaN(b)) return a > b;
  }
  return sig !== prev;
}

/** New: not seen yet, or changed since it was. */
export function isNoticeNew(n: NoticeKey, rec: NoticeSeen | null): boolean {
  if (!rec) return true;
  const prev = rec.seen[n.subject];
  if (prev !== undefined) return isNewerSig(n.change, n.sig, prev);
  if (n.at === null) return true;
  return rec.opened === null || Date.parse(n.at) > Date.parse(rec.opened);
}

/** Listed: not cleared and not dismissed (a dismiss holds until the notice changes). */
export function isNoticeListed(n: NoticeKey, rec: NoticeSeen | null): boolean {
  if (!rec) return true;
  if (n.at !== null && rec.cleared !== null && Date.parse(n.at) <= Date.parse(rec.cleared)) return false;
  const d = rec.dismissed[n.subject];
  return d === undefined ? true : isNewerSig(n.change, n.sig, d);
}

export const countNewNotices = (notices: NoticeKey[], rec: NoticeSeen | null): number => notices.filter((n) => isNoticeNew(n, rec) && isNoticeListed(n, rec)).length;

/** The entries of `base` with `set` put at the end (so they are the latest set), capped. */
function putLast(base: Record<string, string>, set: Record<string, string>): Record<string, string> {
  const out = { ...base };
  for (const k of Object.keys(set)) {
    delete out[k];
    out[k] = set[k]!;
  }
  return capMap(out);
}
const empty = (): NoticeSeen => ({ v: 1, opened: null, cleared: null, seen: {}, dismissed: {} });
const laterOf = (a: string | null, b: string | null): string | null => (a === null ? b : b === null ? a : Date.parse(b) > Date.parse(a) ? b : a);

/**
 * Whether a list is older than the record: another tab looked at a newer list since (its `opened` is later), or the list's
 * time is not a time. An older list never takes back what the record holds; it only adds what the record lacks.
 */
const isOlder = (base: NoticeSeen, now: string): boolean => Number.isNaN(Date.parse(now)) || (base.opened !== null && Date.parse(now) < Date.parse(base.opened));

/** `map` with the list's sigs: a newer list sets every subject it has (the server's state is the truth, also a lower count); an older one only the subjects `map` lacks. */
function withSigs(map: Record<string, string>, notices: NoticeKey[], older: boolean): Record<string, string> {
  const set: Record<string, string> = {};
  for (const n of notices) if (!older || map[n.subject] === undefined) set[n.subject] = n.sig;
  return putLast(map, set);
}

/**
 * The panel was opened with this list: everything in it is seen, and `opened` is the server's time of the list (never the
 * newest `at`: one comment dated ahead by a wrong clock would then hide the new threads that come after it). A list older
 * than the record (another tab opened the panel on a newer one) keeps the record's time and sigs.
 */
export function markNoticesOpened(rec: NoticeSeen | null, list: { now: string; notices: NoticeKey[] }): NoticeSeen {
  const base = rec ?? empty();
  const older = isOlder(base, list.now);
  return { ...base, opened: older ? base.opened : new Date(Date.parse(list.now)).toISOString(), seen: withSigs(base.seen, list.notices, older) };
}

/** Whether `a` is a later state than `b` that both parse as (a higher count, a later time). A text never is. */
function laterState(change: NoticeChange, a: string, b: string): boolean {
  if (change === "count" && !Number.isNaN(Number(a)) && !Number.isNaN(Number(b))) return Number(a) > Number(b);
  if (change === "time" && !Number.isNaN(Date.parse(a)) && !Number.isNaN(Date.parse(b))) return Date.parse(a) > Date.parse(b);
  return false;
}

/** Dismiss the notice as it is shown. Another tab may have dismissed a later state of it: a dismiss never takes that back. */
export function dismissNotice(rec: NoticeSeen | null, n: NoticeKey): NoticeSeen {
  const base = rec ?? empty();
  const prev = base.dismissed[n.subject];
  if (prev !== undefined && laterState(n.change, prev, n.sig)) return base;
  return { ...base, dismissed: putLast(base.dismissed, { [n.subject]: n.sig }) };
}

/** Clear: mark opened, events up to the list's time leave the list, and every current notice is dismissed (an older list: only what the record lacks). */
export function clearNotices(rec: NoticeSeen | null, list: { now: string; notices: NoticeKey[] }): NoticeSeen {
  const base = rec ?? empty();
  const older = isOlder(base, list.now);
  const o = markNoticesOpened(base, list);
  const cleared = Number.isNaN(Date.parse(list.now)) ? base.cleared : laterOf(base.cleared, new Date(Date.parse(list.now)).toISOString());
  return { ...o, cleared, dismissed: withSigs(o.dismissed, list.notices, older) };
}

export const LEFT_KEY = "dp.leftWidth";
export const RIGHT_KEY = "dp.rightWidth";
export const LEFT_OPEN_KEY = "dp.leftOpen";
/** Whether the details panel is open ("1") or folded to its rail ("0"), as a person last chose with its own button. Not set: folded, so that the diagram has the room (CAN-05). */
export const RIGHT_OPEN_KEY = "dp.rightOpen";
/** Whether the Add list is open ("1") or folded to its button ("0"). Not set: folded, for the same reason. */
export const PALETTE_KEY = "dp.paletteOpen";

/** Whether the diagram has its own colours (lines by connection kind, pipeline hues, a tint per kind of box): "off" turns them off. Not set: on. */
export const COLOUR_KEY = "dp.colour";

/** Whether selecting one box fades what is not joined to it: "off" turns it off. Not set: on. */
export const FOCUS_KEY = "dp.focus";

/** Where a person put the bar of quick edits of a selected box ("x,y" on the canvas, see canvas/quickBarPlace.ts). Not set, or empty: beside the box. */
export const QUICK_BAR_KEY = "dp.quickBar";

/** Whether a downloaded picture has its title and its key: "off" leaves both out. Not set: on. */
export const PICTURE_KEY = "dp.pictureKey";

/** How the home page lists projects: "grid" (cards) or "list". */
export const HOME_VIEW_KEY = "dp.homeView";

/** The theme a person chose in this browser: "light" or "dark"; not there: as the computer has it. */
export const THEME_KEY = "dp.theme";

/** Wave 29: the notice about the first intercept point was shown in this browser. */
export const TESTING_NOTICE_KEY = "dp.testingNotice";

/** The name a person types on comments when sign-in is off (kept in this browser only). */
export const AUTHOR_KEY = "dp.commentAuthor";

export const storage = {
  get(k: string) {
    try {
      return window.localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      window.localStorage.setItem(k, v);
    } catch {
      /* storage unavailable: lens choice is not remembered */
    }
  },
  remove(k: string) {
    try {
      window.localStorage.removeItem(k);
    } catch {
      /* storage unavailable: nothing to forget */
    }
  },
};

/**
 * Wave 25a: whether a way to reach an LLM was chosen on this machine. "later" = the person pressed Not now; "handoff" = the
 * person chose their own agent or chat app. Kept in this browser only; "Ask again" (BMO settings) clears it, and "handoff" goes
 * too when the person takes a connected LLM instead (common/bmoConnect.ts).
 */
export const BMO_CONNECT_KEY = "dp.bmoConnect";
/** Wave 25b: the chat app limit in tokens (empty = not set) and which kind of chat app the person uses ("agent" or "chat"); this browser only. */
export const BMO_CHAT_LIMIT_KEY = "dp.bmoChatLimit";
export const BMO_CHAT_APP_KEY = "dp.bmoChatApp";

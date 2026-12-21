/** Browser preferences kept in localStorage (lens, sidebar and panel widths, sidebar and panel open, Add palette open). */
import { exportMeta } from "./exportMode";
/** The lens used to be remembered once per browser; it is now remembered per project (`lensKey`), and this key is only read as a fallback. */
export const LENS_KEY = "dp.lens";
/**
 * The key of the lens remembered for the project in `root` (the folder the model is served from).
 * With sign-in the signed-in name is part of the key: each person has their own remembered lens, and a first
 * sign-in starts in the default lens of the person's role.
 */
export const lensKey = (root: string, user?: string | null) => `${LENS_KEY}:${root || (exportMeta() ? `export:${exportMeta()!.project}` : "")}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** The key of the recent model versions of the project in `root` (like `lensKey`: per project, and per signed-in name). */
export const recentVersionsKey = (root: string, user?: string | null) =>
  `dp.recentVersions:${root || (exportMeta() ? `export:${exportMeta()!.project}` : "")}${user ? `:user:${user.toLowerCase()}` : ""}`;

/** A model version opened before: the model shown (`m`) and what it was compared with (`c`), if anything. */
export interface RecentVersion {
  m: string;
  c?: string;
}
export const RECENT_MAX = 5;
const validModel = (m: unknown): m is string => typeof m === "string" && (m === "main" || (/^(draft|ref):./.test(m) && m.length < 300));
const validCompare = (c: unknown): c is string => typeof c === "string" && (c === "base" || c === "main" || (c.startsWith("ref:") && c.length > 4 && c.length < 300));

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
    out.push(c === undefined ? { m } : { m, c });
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
  const draft = r.m.startsWith("draft:") ? draftName(r.m.slice("draft:".length)) : null;
  if (r.m.startsWith("draft:") && draft === null) return null;
  const compared = r.c?.startsWith("ref:") ? r.c.slice(4) : null;
  if (r.m === "main") return compared ? `Main compared with ${compared}` : null;
  if (draft !== null) return r.c === "main" ? `Draft ${draft} compared with main` : compared ? `Draft ${draft} compared with ${compared}` : `Draft: ${draft}`;
  const ref = r.m.slice(4);
  return r.c === "main" ? `Git: ${ref} compared with main` : compared ? `Git: ${ref} compared with ${compared}` : `Git: ${ref} (read-only)`;
}

export const LEFT_KEY = "dp.leftWidth";
export const RIGHT_KEY = "dp.rightWidth";
export const LEFT_OPEN_KEY = "dp.leftOpen";
export const RIGHT_OPEN_KEY = "dp.rightOpen";
/** Whether the Add palette is open ("1") or collapsed to its button ("0"). Not set: open when the canvas is wide enough. */
export const PALETTE_KEY = "dp.paletteOpen";

/** Whether the diagram has its own colours (lines by connection kind, pipeline hues, a tint per kind of box): "off" turns them off. Not set: on. */
export const COLOUR_KEY = "dp.colour";

/** How the home page lists projects: "grid" (cards) or "list". */
export const HOME_VIEW_KEY = "dp.homeView";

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
 * person chose their own agent or chat app. Kept in this browser only; "Ask again" (BMO settings) clears it.
 */
export const BMO_CONNECT_KEY = "dp.bmoConnect";
/** Wave 25b: the chat app limit in tokens (empty = not set) and which kind of chat app the person uses ("agent" or "chat"); this browser only. */
export const BMO_CHAT_LIMIT_KEY = "dp.bmoChatLimit";
export const BMO_CHAT_APP_KEY = "dp.bmoChatApp";

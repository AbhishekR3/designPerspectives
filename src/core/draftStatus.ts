/**
 * The marks of a draft (Wave 38a, DRF-08): which elements a person marked Deprecated in it. They are `deprecated: [{id, by?, at}]` in
 * the draft's draft.json, never in the model. A stored entry is never pruned: who reads it keeps the ones whose element is there
 * (`liveMarks`), so a mark comes back with its element. Pure.
 */

import { isObj, type Obj } from "./util.js";
import type { DeprecatedMark } from "../shared/types.js";

/** Longer than any ID that dp or an import gives. */
export const MARK_ID_MAX = 2000;

const KEY = "deprecated";

function markOf(v: unknown): DeprecatedMark | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || v.id.length > MARK_ID_MAX || typeof v.at !== "string" || !v.at) return null;
  return { id: v.id, ...(typeof v.by === "string" && v.by ? { by: v.by } : {}), at: v.at };
}

/** The marks in a draft.json; never throws. What cannot be read is no mark, and of two for one element the first counts. */
export function readMarks(meta: unknown): DeprecatedMark[] {
  const list = isObj(meta) ? meta[KEY] : undefined;
  if (!Array.isArray(list)) return [];
  const out = new Map<string, DeprecatedMark>();
  for (const v of list) {
    const mark = markOf(v);
    if (mark && !out.has(mark.id)) out.set(mark.id, mark);
  }
  return [...out.values()];
}

/**
 * The draft.json with one element marked (`on`) or not. Every other key and entry stays, also those that dp cannot read, and a mark that
 * is there already keeps who set it. Null when `deprecated` is there and is no list: dp does not write over that.
 */
export function withMark(meta: Obj, change: DeprecatedMark & { on: boolean }): Obj | null {
  const stored = meta[KEY];
  if (stored !== undefined && !Array.isArray(stored)) return null;
  const { on, ...mark } = change;
  const before: unknown[] = stored ?? [];
  let list = before;
  if (!on) list = before.filter((v) => !(isObj(v) && v.id === mark.id));
  else if (!readMarks(meta).some((m) => m.id === mark.id)) list = [...before, mark];
  const next: Obj = { ...meta, [KEY]: list };
  if (!list.length) delete next[KEY];
  return next;
}

/** The marks on elements that both the draft and its copy of main have: the ones that count. */
export const liveMarks = (marks: readonly DeprecatedMark[], base: { has(id: string): boolean }, draft: { has(id: string): boolean }): DeprecatedMark[] =>
  marks.filter((m) => base.has(m.id) && draft.has(m.id));

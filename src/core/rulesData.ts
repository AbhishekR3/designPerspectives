/**
 * The `rules` block of the sidecar as stored data (MOD-20, Wave 8): which presets are on, and what a team changed of single
 * rules. The rules themselves are the table in src/shared/rules.ts; the edit is in src/core/rules/settings.ts.
 *
 *   "rules": {
 *     "presets": ["c4-basics", "structure"],
 *     "overrides": { "labels": { "off": true }, "structure/bottleneck": { "params": { "dependents": 6 } } }
 *   }
 *
 * As dp writes it: `presets` names every preset that is on, dp's own in the order of the table, and is there only when that is
 * not what a project has by default; `overrides` is there only when a rule was changed, sorted by rule ID, each with `off`,
 * `severity` and `params` (sorted by name) in that order. A block that would say nothing is not written.
 *
 * The sidecar keeps the block as it was read, so a typing slip, or what a newer dp wrote, never stops a project from opening and
 * is not lost. `readRules` is the one reading of it. Its IDs come from a file, so they are only ever keys of a Map or own keys
 * made by `Object.fromEntries`: a rule named "__proto__" is a rule dp does not know, and nothing more.
 *
 * This module imports only util.ts and the shared table, so modelEdits.ts and modelUnits.ts can use it without an import cycle.
 */

import { isObj, type Obj } from "./util.js";
import { DEFAULT_PRESETS, fittingParam, isPresetId, isRuleId, PRESET_IDS, RULE_IDS, ruleDef, type RuleOverride, type RuleParamValue, type RulesSettings } from "../shared/rules.js";
import type { FindingSeverity } from "../shared/types.js";

/** What holds the block: a sidecar. */
export interface RulesHolder {
  rules?: unknown;
}

const SEVERITIES = ["error", "warning", "info"] as const satisfies readonly FindingSeverity[];
export const isSeverity = (v: unknown): v is FindingSeverity => (SEVERITIES as readonly unknown[]).includes(v);

// ------------------------------------------------------------------ the block, taken apart and put together

export interface RulesParts {
  /** Every preset that is on, once: dp's own in the order of the table, then those this dp does not know, as stored. */
  presets: string[];
  /** Entries of the list of presets that are no names, as stored. */
  otherPresets: unknown[];
  /** `presets` or `overrides` as stored when it is no list, or no object: it stays until it is edited itself. */
  unread: { presets?: unknown; overrides?: unknown };
  /** What was changed of each rule, as stored: a value dp cannot read stays until that rule is changed. */
  overrides: Map<string, unknown>;
  /** Other keys of the block (a newer dp's), as stored. */
  rest: [string, unknown][];
}

function inOrder(ids: Iterable<string>): string[] {
  const on = new Set(ids);
  return [...PRESET_IDS.filter((p) => on.has(p)), ...[...on].filter((p) => !isPresetId(p))];
}

/** The parts of a stored block. A part that cannot be read (the block is no object, `presets` no list, `overrides` no object) is as in a project without one. */
export function takeApart(sc: RulesHolder): RulesParts {
  const block: Obj = isObj(sc.rules) ? sc.rules : {};
  const { presets, overrides } = block;
  return {
    presets: Array.isArray(presets) ? inOrder(presets.filter((p) => typeof p === "string")) : [...DEFAULT_PRESETS],
    otherPresets: Array.isArray(presets) ? presets.filter((p) => typeof p !== "string") : [],
    overrides: new Map(isObj(overrides) ? Object.entries(overrides) : []),
    unread: {
      ...(presets !== undefined && !Array.isArray(presets) ? { presets } : {}),
      ...(overrides !== undefined && !isObj(overrides) ? { overrides } : {}),
    },
    rest: Object.entries(block).filter(([k]) => k !== "presets" && k !== "overrides"),
  };
}

/** One rule's change as dp writes it, or undefined when it says nothing. Values are not judged here: what a newer dp wrote stays. */
function tidyOverride(o: Obj): Obj | undefined {
  const { off, severity, params, ...more } = o;
  const limits = isObj(params) ? Object.fromEntries(Object.entries(params).sort(byName)) : params;
  const known: [string, unknown][] = [
    ["off", off],
    ["severity", severity],
    ["params", isObj(limits) && !Object.keys(limits).length ? undefined : limits],
  ];
  const kept = [...known.filter(([, v]) => v !== undefined && v !== null), ...Object.entries(more)];
  return kept.length ? Object.fromEntries(kept) : undefined;
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0);

/** The block as dp writes it, or undefined when it would say nothing. */
export function putTogether({ presets, otherPresets, overrides, unread, rest }: RulesParts): Obj | undefined {
  const on = inOrder(presets);
  const changed: [string, unknown][] = [];
  for (const [id, v] of overrides) {
    const o = isObj(v) && isRuleId(id) ? tidyOverride(v) : v; // of a rule dp does not know, all stays as stored
    if (o !== undefined) changed.push([id, o]);
  }
  const entries: [string, unknown][] = [];
  if ("presets" in unread) entries.push(["presets", unread.presets]);
  else if (otherPresets.length || JSON.stringify(on) !== JSON.stringify(DEFAULT_PRESETS)) entries.push(["presets", [...on, ...otherPresets]]);
  if ("overrides" in unread) entries.push(["overrides", unread.overrides]);
  else if (changed.length) entries.push(["overrides", Object.fromEntries(changed.sort(byName))]);
  entries.push(...rest);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Store the parts; a block that would say nothing is taken out of the sidecar. */
export function storeRules(sc: RulesHolder, parts: RulesParts): void {
  const block = putTogether(parts);
  if (block) sc.rules = block;
  else delete sc.rules;
}

// ------------------------------------------------------------------ reading

/** The rules as a project has them. Never throws: what does not fit counts as not set, and names dp does not know stay in the answer. */
export function readRules(sc: RulesHolder): RulesSettings {
  const { presets, overrides } = takeApart(sc);
  const read: [string, RuleOverride][] = [];
  for (const [id, v] of overrides) {
    const o = readOverride(id, v);
    if (!isRuleId(id) || Object.keys(o).length) read.push([id, o]);
  }
  return { presets, overrides: Object.fromEntries(read) };
}

/** What of one stored change can be read; empty when nothing can. */
export function readOverride(id: string, v: unknown): RuleOverride {
  const out: RuleOverride = {};
  if (!isObj(v)) return out;
  if (typeof v.off === "boolean") out.off = v.off;
  if (isSeverity(v.severity)) out.severity = v.severity;
  const limits: [string, RuleParamValue][] = [];
  for (const [name, stored] of Object.entries(isObj(v.params) ? v.params : {})) {
    const p = paramsOf(id).find((x) => x.id === name);
    const value = p ? fittingParam(p, stored) : plainValue(stored);
    if (value !== undefined) limits.push([name, value]);
  }
  if (limits.length) out.params = Object.fromEntries(limits);
  return out;
}

export const paramsOf = (id: string) => (isRuleId(id) ? (ruleDef(id).params ?? []) : []);

/** The value of a limit dp does not know, when it is one a limit can have. */
function plainValue(v: unknown): RuleParamValue | undefined {
  if (typeof v === "number" || typeof v === "string") return v;
  return Array.isArray(v) && v.every((x): x is string => typeof x === "string") ? [...v] : undefined;
}

// ------------------------------------------------------------------ the pieces a merge compares

/** What a block holds that is of no preset and of no rule. */
export const moreOf = ({ otherPresets, unread, rest }: RulesParts): unknown[] => [otherPresets, unread, rest];
const hasMore = ({ otherPresets, unread, rest }: RulesParts): boolean => otherPresets.length > 0 || rest.length > 0 || Object.keys(unread).length > 0;

/** The block as pieces that merge on their own: the presets that are not as by default, and each rule that was changed. */
export interface RulesPieces {
  presets: [id: string, on: boolean][];
  overrides: [id: string, v: Obj][];
}

/** The pieces of a stored block, or null when it is not exactly as dp writes it: it then stays whole, so that nothing in it is lost. */
export function rulesPieces(raw: unknown): RulesPieces | null {
  const parts = takeApart({ rules: raw });
  if (hasMore(parts) || JSON.stringify(putTogether(parts)) !== JSON.stringify(raw)) return null;
  const overrides: [string, Obj][] = [];
  for (const [id, v] of parts.overrides) {
    if (!isObj(v)) return null;
    overrides.push([id, v]);
  }
  const off = DEFAULT_PRESETS.filter((p) => !parts.presets.includes(p)).map((p): [string, boolean] => [p, false]);
  const on = parts.presets.filter((p) => !(DEFAULT_PRESETS as readonly string[]).includes(p)).map((p): [string, boolean] => [p, true]);
  return { presets: [...off, ...on], overrides };
}

/** The block of these pieces, on top of `raw` when there is a block beside them. */
export function rulesFromPieces(pieces: RulesPieces, raw?: unknown): Obj | undefined {
  const parts = takeApart({ rules: raw });
  const on = new Set(parts.presets);
  for (const [id, is] of pieces.presets) {
    if (is) on.add(id);
    else on.delete(id);
  }
  for (const [id, v] of pieces.overrides) parts.overrides.set(id, v);
  if (pieces.presets.length) delete parts.unread.presets;
  if (pieces.overrides.length) delete parts.unread.overrides;
  return putTogether({ ...parts, presets: [...on] });
}

// ------------------------------------------------------------------ tag groups

/** A limit that names a tag group. */
export interface TagGroupParam {
  rule: string;
  param: string;
}

/** Every limit of the table that names a tag group. */
export const TAG_GROUP_PARAMS: readonly TagGroupParam[] = RULE_IDS.flatMap((rule) =>
  paramsOf(rule)
    .filter((p) => p.kind === "tagGroup")
    .map((p) => ({ rule, param: p.id })),
);

/** A tag group was renamed (`to`) or removed (null): each limit that names it has the new name, or none chosen. */
export function followTagGroup(sc: RulesHolder, from: string, to: string | null, params: readonly TagGroupParam[] = TAG_GROUP_PARAMS): void {
  const parts = takeApart(sc);
  let changed = false;
  for (const { rule, param } of params) {
    const o = parts.overrides.get(rule);
    if (!isObj(o) || !isObj(o.params) || o.params[param] !== from) continue;
    const { [param]: _old, ...others } = o.params;
    parts.overrides.set(rule, { ...o, params: to === null ? others : { ...others, [param]: to } });
    changed = true;
  }
  if (changed) storeRules(sc, parts);
}

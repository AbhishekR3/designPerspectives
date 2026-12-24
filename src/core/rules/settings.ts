/**
 * Which rules a project runs (MOD-20, Wave 8): the one reading of the sidecar's `rules` block (`readRules`) and the one edit of
 * it (`changeRules`). What the block looks like is in src/core/rulesData.ts, the rules are in src/shared/rules.ts.
 *
 * An edit changes one thing at a time and leaves the rest as it is, so two people who change different rules do not undo each
 * other's work, and what a newer dp wrote stays in the file.
 */

import type { Sidecar } from "../designPerspectivesFile.js";
import { ModelError } from "../modelEdits.js";
import { isSeverity, paramsOf, storeRules, takeApart } from "../rulesData.js";
import { isObj, ONE_LINE_BAD, type Obj } from "../util.js";
import { canChangeSeverity, canSwitch, fittingParam, isPresetId, isRuleId, ruleDef, type RuleId, type RuleParam, type RuleParamValue } from "../../shared/rules.js";

export { readRules } from "../rulesData.js";

/** Most entries of a limit that is a list of words, and the most characters of one. */
export const RULE_WORDS_MAX = 50;
export const RULE_WORD_MAX = 60;

/**
 * Change the rules settings. `change` is a `RulesChange` as a client sent it, so every part of it is checked, and nothing is
 * changed when a part is refused (ModelError). A severity or a limit equal to the default is not stored; `off` is stored as
 * given, because false says something: this rule is on although no preset switches it on.
 */
export function changeRules(sc: Sidecar, change: Obj): void {
  only(change, ["presets", "overrides"], "A change of the rules");
  if (change.presets === undefined && change.overrides === undefined) throw new ModelError('Say what to change of the rules: "presets" or "overrides".');
  const parts = takeApart(sc);

  const on = new Set(parts.presets);
  for (const [id, v] of fieldsOf(change.presets, '"presets"')) {
    if (!isPresetId(id)) throw new ModelError(`dp has no preset "${id}".`);
    if (typeof v !== "boolean") throw new ModelError(`The preset "${id}" is on (true) or off (false).`);
    if (v) on.add(id);
    else on.delete(id);
    delete parts.unread.presets;
  }
  parts.presets = [...on];

  for (const [id, v] of fieldsOf(change.overrides, '"overrides"')) {
    if (!isRuleId(id)) throw new ModelError(`dp has no rule "${id}".`);
    if (v === null) parts.overrides.delete(id);
    else parts.overrides.set(id, changedRule(sc, id, parts.overrides.get(id), v));
    delete parts.unread.overrides;
  }
  storeRules(sc, parts);
}

/** The stored change of a rule with `v` on top; a stored value that is no object starts again. */
function changedRule(sc: Sidecar, id: RuleId, stored: unknown, v: unknown): Obj {
  const def = ruleDef(id);
  const change = Object.fromEntries(fieldsOf(v, `The change of "${def.title}"`));
  only(change, ["off", "severity", "params"], `The change of "${def.title}"`);
  const next: Obj = isObj(stored) ? { ...stored } : {};

  if (change.off === null) delete next.off;
  else if (change.off !== undefined) {
    if (!canSwitch(id)) throw new ModelError(whyNoSwitch(id));
    if (typeof change.off !== "boolean") throw new ModelError(`"off" of "${def.title}" must be true, false or null.`);
    next.off = change.off;
  }

  if (change.severity === null) delete next.severity;
  else if (change.severity !== undefined) {
    if (!canChangeSeverity(id)) throw new ModelError(whyNoSeverity(id));
    if (!isSeverity(change.severity)) throw new ModelError(`How serious "${def.title}" is must be one of: error, warning, info.`);
    if (change.severity === def.severity) delete next.severity;
    else next.severity = change.severity;
  }

  if (change.params !== undefined) {
    const params: Obj = isObj(next.params) ? { ...next.params } : {};
    for (const [name, value] of fieldsOf(change.params, `The limits of "${def.title}"`)) {
      const p = paramsOf(id).find((x) => x.id === name);
      if (!p) throw new ModelError(`"${def.title}" has no limit named "${name}".`);
      const clean = value === null ? p.default : cleanParam(p, value, sc);
      if (JSON.stringify(clean) === JSON.stringify(p.default)) delete params[p.id];
      else params[p.id] = clean;
    }
    next.params = params;
  }
  return next;
}

/** A limit's value as sent, checked and tidied: words are trimmed, and an empty or repeated one is left out. */
export function cleanParam(p: RuleParam, v: unknown, sc: Pick<Sidecar, "tagGroups">): RuleParamValue {
  switch (p.kind) {
    case "number": {
      const n = fittingParam(p, v);
      if (n === undefined) throw new ModelError(`"${p.label}" must be a whole number from ${p.min} to ${p.max}.`);
      return n;
    }
    case "tagGroup":
      if (typeof v !== "string") throw new ModelError(`"${p.label}" must be the name of a tag group, or empty for none.`);
      if (v && !sc.tagGroups.some((g) => g.name === v)) throw new ModelError(`No tag group named "${v}".`);
      return v;
    case "list": {
      if (!Array.isArray(v)) throw new ModelError(`"${p.label}" must be a list of words.`);
      if (v.length > RULE_WORDS_MAX) throw new ModelError(`"${p.label}" can have at most ${RULE_WORDS_MAX} entries; this one has ${v.length}.`);
      const words = new Map<string, string>();
      for (const x of v) {
        if (typeof x !== "string") throw new ModelError(`Every entry of "${p.label}" must be text.`);
        const word = x.trim();
        if (ONE_LINE_BAD.test(word))
          throw new ModelError(`An entry of "${p.label}" is one line: it cannot hold a line break, another control character or a character that changes the direction of text.`);
        if ([...word].length > RULE_WORD_MAX) throw new ModelError(`An entry of "${p.label}" can be at most ${RULE_WORD_MAX} characters.`);
        const key = word.toLowerCase();
        if (word && !words.has(key)) words.set(key, word);
      }
      return [...words.values()];
    }
    default: {
      const never: never = p;
      return never;
    }
  }
}

/** The fields of a part of the change; a part that was not sent has none. */
function fieldsOf(v: unknown, what: string): [string, unknown][] {
  if (v === undefined) return [];
  if (!isObj(v)) throw new ModelError(`${what} must be an object.`);
  return Object.entries(v);
}

function only(o: Obj, allowed: readonly string[], what: string): void {
  const other = Object.keys(o).find((k) => !allowed.includes(k));
  if (other !== undefined) throw new ModelError(`${what} can only have: ${allowed.join(", ")}. It has "${other}".`);
}

function whyNoSwitch(id: RuleId): string {
  const def = ruleDef(id);
  if (def.fixed) return `"${def.title}" cannot be switched off. ${def.fixed}`;
  if (def.follows) return `"${def.title}" has no switch of its own: it is on and off with "${isRuleId(def.follows) ? ruleDef(def.follows).title : def.follows}".`;
  return `"${def.title}" is a check of the checklist only. ${def.checklistOnly ?? ""}`.trim();
}

function whyNoSeverity(id: RuleId): string {
  const def = ruleDef(id);
  if (def.fixed) return `How serious "${def.title}" is cannot be changed. ${def.fixed}`;
  if (def.checklistOnly) return `"${def.title}" is a check of the checklist only. ${def.checklistOnly}`;
  return `"${def.title}" is a guess, so it stays a suggestion.`;
}

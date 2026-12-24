/**
 * The Rules page in words and in order (MOD-20): where each rule stands, why it is on or off, what a change of it asks of the
 * server, its limits as text, its findings and its reference notes. What a rule is called and means comes from the one table,
 * src/shared/rules.ts. Pure.
 */

import {
  canChangeSeverity,
  isRuleId,
  PRESET_IDS,
  presetDef,
  presetsOf,
  RULE_IDS,
  RULE_CATEGORY_LABEL,
  ruleDef,
  ruleState,
  type PresetId,
  type RuleCategory,
  type RuleChange,
  type RuleId,
  type RuleOverride,
  type RuleParam,
  type RuleParamValue,
  type RulesSettings,
} from "../../../src/shared/rules.js";
import type { FindingClass, FindingSeverity, FindingsResponse, ReferenceListResponse, ReferenceSummary } from "../../../src/shared/types.js";
import { openFindings, SEVERITY_WORD } from "./findingsText.js";
import { plural } from "./plural.js";

// ------------------------------------------------------------------ the address

const PAGE = "rules";

/** The rule of an address of the page, as written (`rules/c4/line-technology` gives `c4/line-technology`), null for the page itself, undefined when it is another page's. */
export function ruleOfPage(page: string | null): string | null | undefined {
  if (page === PAGE) return null;
  return page?.startsWith(`${PAGE}/`) ? page.slice(PAGE.length + 1) || null : undefined;
}

export const rulesPage = (rule: string | null = null): string => (rule ? `${PAGE}/${rule}` : PAGE);

// ------------------------------------------------------------------ the order of the page

export interface PresetRules {
  id: PresetId;
  rules: {
    id: RuleId;
    /** The preset above this one that shows it already: a rule is shown once. */
    under: PresetId | null;
  }[];
}

export const PRESET_RULES: readonly PresetRules[] = PRESET_IDS.map((id) => ({
  id,
  rules: presetDef(id).rules.map((rule) => {
    const first = presetsOf(rule)[0]!;
    return { id: rule, under: first === id ? null : first };
  }),
}));

const alone = RULE_IDS.filter((r) => presetsOf(r).length === 0);

/** dp's own checks: on until switched off, by category. */
export const OWN_RULES: readonly { category: RuleCategory; label: string; rules: RuleId[] }[] = (Object.keys(RULE_CATEGORY_LABEL) as RuleCategory[])
  .filter((c) => c !== "checklist")
  .map((category) => ({ category, label: RULE_CATEGORY_LABEL[category], rules: alone.filter((r) => ruleDef(r).category === category) }))
  .filter((g) => g.rules.length);

/** The checks of the checklist that can be findings too: off until switched on one by one. */
export const CHECKLIST_RULES_LISTED: readonly RuleId[] = alone.filter((r) => ruleDef(r).category === "checklist" && !ruleDef(r).checklistOnly);
/** Those that never are. */
export const CHECKLIST_ONLY: readonly RuleId[] = RULE_IDS.filter((r) => ruleDef(r).checklistOnly);

// ------------------------------------------------------------------ words

/** A rule in words; the ID as it is when this dp does not know the rule. */
export const ruleTitle = (rule: string): string => (isRuleId(rule) ? ruleDef(rule).title : rule);

const quoted = (names: readonly string[]): string => names.map((n) => `“${n}”`).join(" and ");

/** How sure a finding is. */
export const CLASS_TEXT: Record<FindingClass, string> = {
  computed: "Computed: a plain check of what is there, not a guess.",
  approximate: "Approximate: worked out from a part of the picture, so it can be off.",
  heuristic: "A guess worth a look: a possible risk, not a proven problem.",
  proposed: "Proposed by BMO: look at it before you act on it.",
};

/** Why nobody can choose how serious a rule is, or null when a team can. */
export function severityReason(rule: RuleId): string | null {
  if (canChangeSeverity(rule)) return null;
  return ruleDef(rule).class === "heuristic" ? "A guess stays a suggestion." : "This cannot be changed.";
}

/** Said beside the choice "Problem", and when it was made. */
export const PROBLEM_NOTE = "A problem fails dp check and cannot be acknowledged: findings of this rule that were acknowledged are open again.";

/** Why a rule is on or off. */
export function whyText(settings: RulesSettings, rule: RuleId): string {
  const def = ruleDef(rule);
  const st = ruleState(settings, rule);
  const titles = (ids: readonly PresetId[]) => quoted(ids.map((p) => presetDef(p).title));
  const all = presetsOf(rule);
  if (def.checklistOnly) return def.checklistOnly;
  if (def.fixed) return def.fixed;
  if (def.follows) return `On and off with “${ruleTitle(def.follows)}”.`;
  if (st.why === "always") return "One of dp's own checks: on until it is switched off.";
  if (st.why === "preset") {
    // A rule of two presets stays on while one of them is.
    const others = all.filter((p) => !st.presets.includes(p));
    return `On with ${titles(st.presets)}.${others.length ? ` It is in ${titles(others)} too, which ${others.length === 1 ? "is" : "are"} off.` : ""}`;
  }
  if (st.why === "alone") return all.length ? `This rule alone is switched on: ${titles(all)} ${all.length === 1 ? "is" : "are"} off.` : "Switched on.";
  if (st.why === "switched-off") return st.presets.length ? `This rule alone is switched off: ${titles(st.presets)} ${st.presets.length === 1 ? "is" : "are"} on.` : "Switched off.";
  return all.length ? `Off: ${titles(all)} ${all.length === 1 ? "is" : "are"} off.` : "Off until it is switched on. The checklist checks it either way.";
}

/** Whether a team changed something of this one rule. */
export function isChanged(settings: RulesSettings, rule: RuleId): boolean {
  const o = settings.overrides[rule];
  return !!o && (o.off !== undefined || o.severity !== undefined || Object.keys(o.params ?? {}).length > 0);
}

/** What switching a preset leaves as it is, or null when it leaves nothing. */
export function keptText(settings: RulesSettings, preset: PresetId): string | null {
  const n = presetDef(preset).rules.filter((r) => isChanged(settings, r)).length;
  if (!n) return null;
  return n === 1 ? "1 of its rules has a change of its own. Switching the preset keeps it." : `${n} of its rules have changes of their own. Switching the preset keeps them.`;
}

/** The presets that are on, by name; one that this dp does not know is named by `otherNotChecked`. */
export function presetsOnText(settings: RulesSettings): string {
  const on = PRESET_IDS.filter((p) => settings.presets.includes(p)).map((p) => presetDef(p).title);
  return on.length ? `On now: ${on.join(", ")}.` : "None is on now.";
}

/** The other presets a rule is in, or null: beside a rule that can be on although the preset around it is off. */
export function alsoInText(rule: RuleId, preset: PresetId): string | null {
  const others = presetsOf(rule).filter((p) => p !== preset);
  return others.length ? `also in ${others.map((p) => presetDef(p).title).join(", ")}` : null;
}

/** What stays on when a preset is switched off, because another preset has it too; null when nothing does. */
export function staysText(settings: RulesSettings, preset: PresetId): string | null {
  const after: RulesSettings = { ...settings, presets: settings.presets.filter((p) => p !== preset) };
  const said = presetDef(preset)
    .rules.map((r) => ({ title: ruleTitle(r), st: ruleState(after, r) }))
    .filter(({ st }) => st.why === "preset")
    .map(({ title, st }) => `“${title}” stays on with ${quoted(st.presets.map((p) => presetDef(p).title))}.`);
  return said.length ? said.join(" ") : null;
}

/** How many rules of a preset are on, where its own switch does not say it: off, or not all of them; null when all are on with it. */
export function rulesOnText(settings: RulesSettings, preset: PresetId): string | null {
  const { rules } = presetDef(preset);
  const on = rules.filter((r) => ruleState(settings, r).on).length;
  if (on === rules.length && settings.presets.includes(preset)) return null;
  return on ? `${on} of ${rules.length} rules on` : plural(rules.length, "rule");
}

/** What the rules of a preset that are on found, together. A rule that could not be checked never reads as a clean one. */
export function presetFoundText(counts: ReadonlyMap<string, RuleCount>, settings: RulesSettings, preset: PresetId): string {
  const on = presetDef(preset).rules.filter((r) => ruleState(settings, r).on);
  const open = on.reduce((n, r) => n + (counts.get(r)?.open ?? 0), 0);
  return `${plural(open, "open finding")}${on.some((r) => counts.get(r)?.notChecked.length) ? ", not all checked" : ""}`;
}

/**
 * What differs between two states of the settings, read out when the page did not make the change itself: undo and redo, or a change
 * from elsewhere. A rule that only follows its preset is left out. Null: nothing.
 */
export function changedText(before: RulesSettings, after: RulesSettings): string | null {
  const said: string[] = [];
  for (const p of PRESET_IDS) {
    const on = after.presets.includes(p);
    if (on !== before.presets.includes(p)) said.push(`${presetDef(p).title} is ${on ? "on" : "off"}.`);
  }
  for (const rule of RULE_IDS) {
    if (JSON.stringify(before.overrides[rule]) === JSON.stringify(after.overrides[rule])) continue;
    const [was, is] = [ruleState(before, rule), ruleState(after, rule)];
    const parts = [
      ...(was.on !== is.on ? [is.on ? "on" : "off"] : []),
      ...(was.severity !== is.severity ? [SEVERITY_WORD[is.severity]] : []),
      ...(ruleDef(rule).params ?? []).filter((p) => !same(was.params[p.id]!, is.params[p.id]!)).map((p) => limitSaid(p, is.params[p.id]!)),
    ];
    if (parts.length) said.push(`${ruleDef(rule).title}: ${parts.join(", ")}.`);
  }
  if (!said.length) return null;
  return said.length > 3 ? "Several rules changed." : said.join(" ");
}

// ------------------------------------------------------------------ changes, as the server takes them (`PATCH /api/rules-settings`)

/** Switch one rule: a change of its own only when its presets, or dp, say otherwise. */
export function switchRule(settings: RulesSettings, rule: RuleId, on: boolean): RuleChange {
  const own: RuleOverride = { ...settings.overrides[rule] };
  delete own.off;
  const without: RulesSettings = { ...settings, overrides: { ...settings.overrides, [rule]: own } };
  return { off: ruleState(without, rule).on === on ? null : !on };
}

export const chooseSeverity = (rule: RuleId, severity: FindingSeverity): RuleChange => ({ severity: severity === ruleDef(rule).severity ? null : severity });

const same = (a: RuleParamValue | readonly string[], b: RuleParamValue | readonly string[]): boolean => JSON.stringify(a) === JSON.stringify(b);

export const setLimit = (p: RuleParam, value: RuleParamValue): RuleChange => ({ params: { [p.id]: same(value, p.default) ? null : value } });

// ------------------------------------------------------------------ limits as text

/** A limit's value in its field. */
export const limitText = (value: RuleParamValue): string => (Array.isArray(value) ? value.join(", ") : String(value));

/** A limit's value to read. */
export const limitWords = (p: RuleParam, value: RuleParamValue): string => limitText(value) || (p.kind === "tagGroup" ? "None chosen" : "None");

/** A limit with its value, read out: a number goes on from its label ("Lines, from 5"), a choice or a list stands after it. */
export const limitSaid = (p: RuleParam, value: RuleParamValue): string => `${p.label}${p.kind === "number" ? "" : ":"} ${limitWords(p, value)}`;

/** What a limit takes, for its hint. `groups`: how many tag groups there are to choose from. */
export function limitRange(p: RuleParam, groups: number): string {
  if (p.kind === "number") return `From ${p.min} to ${p.max}. dp's own: ${p.default}.`;
  if (p.kind === "list") return `Words, with commas between them. dp's own: ${limitWords(p, [...p.default])}.`;
  return groups ? "" : "This model has no tag group yet: make one with “New tag group” in the sidebar.";
}

/** What was typed as a value, or why it is none. */
export function readLimit(p: RuleParam, text: string): { value: RuleParamValue } | { problem: string } {
  const t = text.trim();
  if (p.kind === "tagGroup") return { value: text };
  if (p.kind === "number") {
    const n = /^\d{1,15}$/.test(t) ? Number(t) : NaN;
    return n >= p.min && n <= p.max ? { value: n } : { problem: `A whole number from ${p.min} to ${p.max}.` };
  }
  const seen = new Set<string>();
  const words = t
    .split(",")
    .map((w) => w.trim())
    .filter((w) => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
  return { value: words };
}

export const sameLimit = same;

// ------------------------------------------------------------------ findings by rule

export interface RuleCount {
  open: number;
  acknowledged: number;
  stale: number;
  /** Why it was not checked, or not on everything. */
  notChecked: string[];
}

/**
 * Whether the count of a rule that is on is still to come: the findings at hand were asked for with other settings, in which it
 * was off or had other limits. Null: there are no findings yet.
 */
export function stillChecking(askedWith: RulesSettings | null, settings: RulesSettings, rule: RuleId): boolean {
  if (!askedWith) return true;
  const was = ruleState(askedWith, rule);
  return !was.on || JSON.stringify(was.params) !== JSON.stringify(ruleState(settings, rule).params);
}

export const NO_COUNT: RuleCount = { open: 0, acknowledged: 0, stale: 0, notChecked: [] };

export function countByRule(r: FindingsResponse): Map<string, RuleCount> {
  const out = new Map<string, RuleCount>();
  const at = (rule: string): RuleCount => {
    let c = out.get(rule);
    if (!c) out.set(rule, (c = { open: 0, acknowledged: 0, stale: 0, notChecked: [] }));
    return c;
  };
  for (const f of openFindings(r)) at(f.rule).open++;
  for (const f of r.findings) if (f.acknowledged) at(f.rule).acknowledged++;
  for (const a of r.stale) at(a.rule).stale++;
  for (const n of r.notChecked) for (const rule of n.rules) at(rule).notChecked.push(n.reason);
  return out;
}

/** Why something was not checked that is about no rule on the page: a preset or a rule the settings name and this dp does not know. */
export const otherNotChecked = (r: FindingsResponse): string[] => r.notChecked.filter((n) => !n.rules.some(isRuleId)).map((n) => n.reason);

/** "12 open, 1 acknowledged". A check that did not run never reads as a clean one. */
export function countText(c: RuleCount): string {
  const parts = [...(c.open ? [`${c.open} open`] : []), ...(c.acknowledged ? [`${c.acknowledged} acknowledged`] : [])];
  if (c.notChecked.length) parts.push(parts.length ? "not all checked" : "Not checked");
  return parts.join(", ") || "Nothing found";
}

/** The part of an answer that is about one rule. */
export function ofRule(r: FindingsResponse, rule: string): FindingsResponse {
  const more = r.more?.filter((m) => m.rule === rule);
  return {
    findings: r.findings.filter((f) => f.rule === rule),
    ...(more?.length ? { more } : {}),
    stale: r.stale.filter((a) => a.rule === rule),
    notChecked: r.notChecked.filter((n) => n.rules.includes(rule)),
  };
}

// ------------------------------------------------------------------ reference notes

/** The notes about a rule: the one it names itself first, then those that name the rule. A hub's note that the project replaced is left out. */
export function notesOfRule(entries: readonly ReferenceSummary[], rule: string): ReferenceSummary[] {
  const own = isRuleId(rule) ? ruleDef(rule).reference : undefined;
  return entries.filter((e) => !e.overridden && (e.slug === own || e.rules.includes(rule))).sort((a, b) => Number(b.slug === own) - Number(a.slug === own));
}

/** Whether adding the starter entries can bring the note of this rule: it names one, and not all of them are here. */
export const startersHelp = (list: ReferenceListResponse, rule: RuleId): boolean => list.canEdit && !!ruleDef(rule).reference && list.starters.added < list.starters.total;

/** The rules a note is about: those it names, and those that name it. What this dp does not know as a rule stays as written. */
export function rulesOfNote(e: Pick<ReferenceSummary, "slug" | "rules">): { known: RuleId[]; unknown: string[] } {
  const named = new Set(e.rules);
  return { known: RULE_IDS.filter((r) => named.has(r) || ruleDef(r).reference === e.slug), unknown: [...named].filter((r) => !isRuleId(r)) };
}

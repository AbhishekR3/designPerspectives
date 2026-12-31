/**
 * Findings (Wave 6, MOD-19): one shape for everything a check says "needs a look" (`Finding` in src/shared/types.ts).
 *
 * A **producer** reads one version of the model (and, for some, code or stores the caller passes in) and gives a
 * `ProducerResult`: what it found, and what it could not check. `finish` turns the results of all producers into findings:
 * it leaves out the rules a team switched off, makes the IDs (ackData.ts), joins the stored acknowledgements (`dp.acks`), works
 * out which acknowledgements are stale and leaves out what the reader may not see. The rules, with the key facts of their
 * findings, are the table in src/shared/rules.ts. `findingsResponse` sorts them for the API and the page; `checkLines` gives the
 * lines `dp check` prints, in the order the producers found them.
 *
 * An acknowledgement is **stale** only when the check that made its finding ran on that finding and did not find it: its rule
 * is one a result answers for (`rules`), and neither the rule nor the finding was skipped. A rule nobody ran, or one this
 * version of dp does not know, is never a reason to call an acknowledgement stale. Nor is a rule that is switched off: what was
 * acknowledged counts again when it is switched on. One that stands on another object than its finding is about (a file edited by
 * hand) counts for nothing, and is stale whenever its rule is on.
 *
 * No title, detail, evidence or reason in a finding holds an absolute path; only a line of `dp check` may. Evidence names, by
 * element ID, every element whose name the title or the detail shows.
 *
 * **What a reader may not see** (Wave 19): the checks run on the whole model, because on the part a person sees they would say untrue
 * things ("nothing uses this file"), and `finish` leaves out every finding that tells of something hidden: its target, what the evidence
 * names, all it is about (`involved`) and what its texts count or rest on without a name (`restsOn`). So a visible box with a hidden
 * neighbour loses the whole finding that counts it. A reason why something was not checked becomes one fixed sentence then.
 *
 * Here too are the two kinds computed from the model alone: broken connections and structural bottleneck candidates. The
 * checks that read code, decisions, data access, samples and stored files are in findingChecks.ts, with `computeFindings`,
 * which runs them all on one version.
 *
 * Imports core and shared code only: never cliReports.ts nor src/core/rules/index.ts (which import this module, the second also
 * through src/import/unmappedCode.ts) and nothing of src/assistant.
 */

import { ACKS_KEY, findingId, isAbout, onContract, readAcks, ruleOf, type StoredAck } from "./ackData.js";
import { ackHolders } from "./acknowledgements.js";
import { targetNamesIn } from "./comments.js";
import { parseKey, titleOf, validRef } from "./diagrams.js";
import { getJson, STAGES_KEY, type Index } from "./modelEdits.js";
import { elementsOfTarget } from "./targets.js";
import { isObj, str, terminalLine } from "./util.js";
import { closesPath, hidesDiagram, NOTHING_HIDDEN, type HiddenSet } from "./visibility.js";
import { VIEW_LISTS, type Relationship, type View, type Workspace } from "./workspace.js";
import { HIDDEN_NOT_CHECKED } from "../shared/hidingWords.js";
import { DEFAULT_RULES, isPresetId, isRuleId, ruleDef, RULES, ruleState, type RuleId, type RulesSettings, type RuleState } from "../shared/rules.js";
import { FINDINGS_PER_RULE, type Finding, type FindingEvidence, type FindingSeverity, type FindingsResponse, type ObjectTarget, type StaleAcknowledgement } from "../shared/types.js";

/** Whether a finding may be acknowledged: an error may not, it must be fixed. */
export const canAcknowledge = (f: Pick<Finding, "severity">): boolean => f.severity !== "error";

// ------------------------------------------------------------------ what a producer gives

/** What makes a finding the same finding on the next run. */
export interface FindingKey {
  rule: RuleId;
  target: ObjectTarget;
  /** The rule's key facts, in the order RULES (src/shared/rules.ts) names them. */
  facts: readonly string[];
}

/** One check: the rules it answers for, and what it gives. */
export interface Check {
  rules: readonly RuleId[];
  run: () => ProducerResult;
}

/** Why what needs the model's index did not run. */
export const SHARED_ID = "Two objects of the model share an ID, so dP cannot tell its objects apart.";
/** Why nothing about decisions is known when their folder is there and cannot be listed. */
export const DECISIONS_UNLISTED = "dP cannot list the folder of the decisions, so nothing they say was checked.";

/** What decision files that cannot be read leave open. */
export function decisionsUnread(files: readonly string[]): string {
  const [one, shown] = [files.length === 1, files.slice(0, 3).map((f) => `"${f}"`)];
  return `${one ? "A decision file" : `${files.length} decision files`} cannot be read, so what ${one ? "it says" : "they say"} was not checked: ${shown.join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}.`;
}

/** The result of a check that did not run, with why: a sentence for people, with no absolute path. `restsOn`: as in `NotRun`. */
export const notRun = (rules: readonly RuleId[], reason: string, restsOn?: RestsOn): ProducerResult => ({ rules, found: [], notRun: [{ rules, reason, ...(restsOn && { restsOn }) }] });

/** A check that needs the model's index, and says so when there is none. */
export const withIndex = (idx: Index | null, rules: readonly RuleId[], look: (idx: Index) => ProducerResult): Check => ({ rules, run: () => (idx ? look(idx) : notRun(rules, SHARED_ID)) });

/** The state of a rule under a project's settings, worked out once per rule. */
export type StateOf = (rule: RuleId) => RuleState;

export function statesOf(settings: RulesSettings): StateOf {
  const known = new Map<RuleId, RuleState>();
  return (rule) => {
    const state = known.get(rule) ?? ruleState(settings, rule);
    known.set(rule, state);
    return state;
  };
}

/** What the checks give, without those whose rules are all switched off: they do not run. */
export const runChecks = (checks: readonly Check[], state: StateOf): ProducerResult[] => checks.filter((c) => c.rules.some((r) => state(r).on)).map((c) => c.run());

/**
 * Lines of `dp check` that stand for several findings together ("3 stored attachments are not used: ..."). `lines` gets what
 * the producer kept about each finding that is not acknowledged (at least one), in the order found.
 */
export interface LineGroup<T = unknown> {
  lines(open: readonly T[]): string[];
}

/** What `dp check` prints for a finding: its own line, or its part of a group's lines. */
export type CheckLine = string | { group: LineGroup; about: unknown };

/** One finding's part in a group's lines: `about` is what the group's `lines` needs to know of it. */
export const inGroup = <T>(group: LineGroup<T>, about: T): CheckLine => ({ group, about });

export interface Found extends FindingKey {
  title: string;
  detail: string;
  evidence: FindingEvidence[];
  /** The IDs of all elements it is about, where the evidence may name only the first ones, and of all lines where it is about several. Not sent; a design review of one part looks at them. */
  involved?: readonly string[];
  /** Whether its texts tell of something hidden that neither the evidence nor `involved` names. */
  restsOn?: RestsOn;
  couldNotCheck?: string[];
  /** What `dp check` prints (it may hold an absolute path; nothing else here may); null when it prints nothing for it. */
  line: CheckLine | null;
}

/**
 * What a reader may not see, for a text that counts something without naming it, or that is true only because of it. Asked only for a
 * reader who may not see everything, so it may work out what the check itself had no need of.
 */
export interface Hides {
  /**
   * Whether one of these elements and relationships is hidden. For a person whose role has a "Cannot see" list, one that the model does not
   * have counts as hidden too: nothing says whether it was deleted, is hidden in another version, or never was there.
   */
  any(ids: Iterable<string>): boolean;
  /** Whether a decision is, by its file. */
  decision(file: string): boolean;
  /** Whether a diagram or a flow is, by its key: what it is about, or a step of it, whose numbers are those of the whole flow. */
  diagram(key: string): boolean;
  /** Whether a sticky note is, by its ID. */
  note(id: string): boolean;
  /** Whether a path of the code folder is closed. */
  path(rel: string): boolean;
}

/** Whether a text rests on something hidden. */
export type RestsOn = (hides: Hides) => boolean;

/** `RestsOn` of a text about these elements and relationships. */
export const resting = (ids: Iterable<string>): RestsOn => {
  const list = [...ids];
  return (hides) => hides.any(list);
};

/** `RestsOn` of a text that says that one of these is there, whichever: one that is seen is enough for it. */
export const restingOnAll = (ids: Iterable<string>): RestsOn => {
  const list = [...ids];
  return (hides) => list.every((id) => hides.any([id]));
};

/** `RestsOn` of a text that names these decision files. */
export const namingDecisions =
  (files: readonly string[]): RestsOn =>
  (hides) =>
    files.some((f) => hides.decision(f));

/** Rules that did not run, or not on everything, and why. */
export interface NotRun {
  rules: readonly RuleId[];
  /** A sentence for people with no absolute path. */
  reason: string;
  /** Whether it names or counts something hidden: the reader gets a sentence that says neither then. A reason without this one says nothing about a part of the model. */
  restsOn?: RestsOn;
}

export interface ProducerResult {
  /** The rules this producer answers for: it found every finding of them there is, apart from what it says it skipped. */
  rules: readonly RuleId[];
  /** In the order `dp check` prints them. */
  found: Found[];
  /**
   * Rules that did not run this time, or not on everything (one of several files could not be read: `found` then holds what the rest
   * gave), and why. No acknowledgement of such a rule is called stale.
   */
  notRun?: NotRun[];
  /** Single findings it could not tell about: neither found nor gone. */
  skipped?: FindingKey[];
}

// ------------------------------------------------------------------ from results to findings

export interface FindingItem {
  finding: Finding;
  /** As `Found.involved`. */
  involved?: readonly string[];
  line: CheckLine | null;
}

/** A finding a check could not tell about: neither found nor gone. */
export interface SkippedFinding {
  id: string;
  rule: RuleId;
  target: ObjectTarget;
}

export interface FindingsRun {
  /** In the order found: the order of `dp check`. */
  items: FindingItem[];
  stale: StaleAcknowledgement[];
  /** What was not checked, or not all of it: the rules of each reason together, in the order of the checks. */
  notChecked: { rules: string[]; reason: string }[];
  /** The single findings no check could tell about, of the rules that are on; nothing hidden. Not sent; a design review reads it. */
  skipped: SkippedFinding[];
}

export interface FinishInput {
  /** The version of the model the results are about. */
  workspace: Workspace;
  /** Its index; null when it cannot be built (two objects share an ID): then only the project's acknowledgements are known and none is stale. */
  index: Index | null;
  /** What the reader may not see; left out: nothing. */
  hidden?: HiddenInput;
  /** Where a path of the code folder leads, for `hidden`; left out: no code was looked at. */
  realPath?: RealPath;
  /** Which rules are on and how serious each is (`readRules` of the version's sidecar); dp's defaults when left out. */
  settings?: RulesSettings;
}

/** The IDs of findings, unique in one run: a second finding with the same key gets its occurrence number added to its facts. */
function idMaker(): (k: FindingKey) => string {
  const seen = new Map<string, number>();
  return (k) => {
    const id = findingId(k.rule, k.target, k.facts);
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return n === 1 ? id : findingId(k.rule, k.target, [...k.facts, `#${n}`]);
  };
}

/** What a reader may not see: what their role hides in the version (visibility.ts), or only the IDs of elements. */
export type HiddenInput = HiddenSet | ReadonlySet<string>;

/** The path a path of the code folder really is, with links resolved (`CodeSource.resolved`); null or undefined when nothing says. */
export type RealPath = (rel: string) => string | null | undefined;

const hiddenSet = (given: HiddenInput = NOTHING_HIDDEN): HiddenSet => ("ids" in given ? given : { ...NOTHING_HIDDEN, elements: given, ids: given });

/** Whether the reader's role has a "Cannot see" list, whatever it hides now: only the set of such a role has a key. */
export const hasRule = (given?: HiddenInput): boolean => hiddenSet(given).key !== "";

/** Whether something about a target is hidden, beside the questions of `Hides`. */
interface HidesTarget extends Hides {
  target(t: ObjectTarget): boolean;
}

/**
 * What `given` hides in this version; null when the reader may see all of it. An element is hidden when it is in the set or inside one that
 * is, a relationship when it is or an end of it is. A model that cannot be indexed cannot say what a target is about: all of it is
 * hidden then, as src/core/notices.ts has it. `realPath`: where a path of the code folder leads, so that a link into a closed place is
 * closed as well: whoever names it in an open part would else be told what is in the file.
 */
export function hidesIn(ws: Workspace, idx: Index | null, given: HiddenInput | undefined, realPath?: RealPath): HidesTarget | null {
  const hidden = hiddenSet(given);
  const { ids } = hidden;
  const ruled = hasRule(hidden);
  if (!ruled && !ids.size) return null;
  if (!idx || hidden.everything) return { target: () => true, any: () => true, decision: () => true, diagram: () => true, note: () => true, path: () => true };
  const known = new Map<string, boolean>();
  const look = (id: string): boolean => {
    if (ids.has(id)) return true;
    if (idx.elements.has(id)) return idx.ancestors(id).some((a) => ids.has(a));
    const r = idx.relationships.get(id);
    return r ? any([r.sourceId, r.destinationId]) : ruled;
  };
  const isHidden = (id: string): boolean => {
    const was = known.get(id) ?? look(id);
    known.set(id, was);
    return was;
  };
  const any = (list: Iterable<string>): boolean => {
    for (const id of list) if (isHidden(id)) return true;
    return false;
  };
  /** The lines a flow goes over. A plain set of IDs is only asked what a diagram is about. */
  const steps = new Map(ruled ? ws.views.dynamicViews.map((v) => [v.key, v.relationships.map((step) => step.id)]) : []);
  const isThere = (key: string): boolean => {
    const r = parseKey(key);
    return steps.has(key) || (r !== null && validRef(idx, r));
  };
  const diagram = (key: string): boolean => hidesDiagram(hidden, key) || (ruled && !isThere(key)) || any(elementsOfTarget(ws, idx, { type: "diagram", id: key })) || any(steps.get(key) ?? []);
  const target = (t: ObjectTarget): boolean => {
    if (t.type === "project") return false;
    return t.type === "diagram" ? diagram(t.id) : any([t.id]);
  };
  const closed = closesPath(hidden);
  const path = (rel: string): boolean => {
    if (closed(rel)) return true;
    const real = ruled ? realPath?.(rel) : undefined;
    return typeof real === "string" && real !== rel && closed(real);
  };
  return { target, any, decision: (file) => hidden.decisions.has(file), diagram, note: (id) => hidden.notes.has(id), path };
}

/** Whether a finding tells of something the reader may not see. The path of a stored file is none of the code folder. */
const tellsHidden = (hides: HidesTarget, f: Found): boolean =>
  hides.target(f.target) ||
  hides.any(f.evidence.flatMap((e) => (e.element === undefined ? [] : [e.element]))) ||
  hides.any(f.involved ?? []) ||
  (!f.rule.startsWith("attachment/") && f.evidence.some((e) => e.path !== undefined && hides.path(e.path))) ||
  (f.restsOn?.(hides) ?? false);

/** The results without the rules that are off, as if nothing had looked for them: not found, not skipped, not "not checked". */
function onlyOn(results: readonly ProducerResult[], state: StateOf): ProducerResult[] {
  const on = (rule: RuleId): boolean => state(rule).on;
  return results.map((r) => ({
    rules: r.rules.filter(on),
    found: r.found.filter((f) => on(f.rule)),
    skipped: r.skipped?.filter((k) => on(k.rule)),
    notRun: r.notRun?.map((n) => ({ ...n, rules: n.rules.filter(on) })).filter((n) => n.rules.length),
  }));
}

/** Names of the settings shown in the reason; the rest are counted. */
const UNKNOWN_SHOWN = 5;

/** The presets and rules the settings name and this version of dp does not know, as one check that did not run. */
export function unknownSettings(settings: RulesSettings): FindingsRun["notChecked"] {
  const rules = Object.keys(settings.overrides).filter((id) => !isRuleId(id));
  const names = [...settings.presets.filter((id) => !isPresetId(id)), ...rules].map((id) => `"${terminalLine(id.slice(0, 80))}"`);
  if (!names.length) return [];
  const more = names.length > UNKNOWN_SHOWN ? ` and ${names.length - UNKNOWN_SHOWN} more` : "";
  const [does, wrote] = names.length === 1 ? ["it does", "it, or it has a typing slip"] : ["they do", "them, or they have typing slips"];
  const reason = `The rules of this project name ${names.slice(0, UNKNOWN_SHOWN).join(", ")}${more}, which this version of dP does not know, so ${does} nothing here. A newer dP wrote ${wrote}.`;
  return [{ rules: rules.slice(0, UNKNOWN_SHOWN), reason }];
}

/**
 * The findings of one run: with their IDs, the acknowledgements joined by ID, what is hidden left out, and the stale
 * acknowledgements: the finding is gone, or it is about another object than the one they stand on. Here, and nowhere else, the
 * settings decide which rules count and how serious each one is.
 */
export function finish(given: readonly ProducerResult[], input: FinishInput): FindingsRun {
  const { workspace: ws, index: idx, settings = DEFAULT_RULES } = input;
  const hides = hidesIn(ws, idx, input.hidden, input.realPath);
  const state = statesOf(settings);
  const results = onlyOn(given, state);

  const acks: { ack: StoredAck; target: ObjectTarget }[] = [];
  const ruled = hasRule(input.hidden);
  for (const { holder, target } of ackHolders(ws, idx)) {
    if (holder.properties?.[ACKS_KEY] === undefined) continue;
    // Neither joined nor called stale for a person with a rule, as the model they see has none (`onContract`).
    for (const ack of readAcks(holder)) if (!ruled || !onContract(ack.finding)) acks.push({ ack, target });
  }
  // Only on the object its finding is about: an acknowledgement elsewhere (a file edited by hand) silences nothing, so nobody
  // can miss in a review what is silenced.
  const ackOf = new Map<string, StoredAck>();
  const misplaced = new Set<StoredAck>();
  for (const { ack, target } of acks) {
    if (!isAbout(ack.finding, target)) misplaced.add(ack);
    else if (!ackOf.has(ack.finding)) ackOf.set(ack.finding, ack);
  }

  // IDs are given before anything is hidden, so they are the same for every reader. What was skipped is numbered after what was found.
  const idFor = idMaker();
  const known = new Set<string>();
  const items: FindingItem[] = [];
  for (const f of results.flatMap((r) => r.found)) {
    const id = idFor(f);
    known.add(id);
    if (hides && tellsHidden(hides, f)) continue;
    const { severity } = state(f.rule);
    const finding: Finding = { id, rule: f.rule, target: f.target, severity, class: ruleDef(f.rule).class, outcome: "found", title: f.title, detail: f.detail, evidence: f.evidence };
    if (f.couldNotCheck?.length) finding.couldNotCheck = f.couldNotCheck;
    const ack = canAcknowledge(finding) ? ackOf.get(id) : undefined;
    if (ack) finding.acknowledged = { reason: ack.reason, ...(ack.by === undefined ? {} : { by: ack.by }), date: ack.date };
    items.push({ finding, ...(f.involved ? { involved: f.involved } : {}), line: f.line });
  }
  const skipped: SkippedFinding[] = [];
  for (const k of results.flatMap((r) => r.skipped ?? [])) {
    const id = idFor(k);
    known.add(id);
    if (!hides?.target(k.target)) skipped.push({ id, rule: k.rule, target: k.target });
  }

  const missed = results.flatMap((r) => r.notRun ?? []);
  const ran = new Set<string>(results.flatMap((r) => r.rules));
  for (const n of missed) for (const rule of n.rules) ran.delete(rule);
  const stale: StaleAcknowledgement[] = [];
  if (idx) {
    for (const { ack, target } of acks) {
      const rule = ruleOf(ack.finding);
      if (isRuleId(rule) && !state(rule).on) continue;
      if (hides?.target(target) || (!misplaced.has(ack) && (known.has(ack.finding) || !ran.has(rule)))) continue;
      stale.push({ finding: ack.finding, reason: ack.reason, ...(ack.by === undefined ? {} : { by: ack.by }), date: ack.date, rule, target });
    }
  }
  const byReason = new Map<string, Set<string>>();
  for (const n of missed) {
    const reason = hides && n.restsOn?.(hides) ? HIDDEN_NOT_CHECKED : n.reason;
    const rules = byReason.get(reason) ?? new Set<string>();
    for (const r of n.rules) rules.add(r);
    byReason.set(reason, rules);
  }
  return { items, stale, notChecked: [...[...byReason].map(([reason, rules]) => ({ rules: [...rules], reason })), ...unknownSettings(settings)], skipped };
}

const SEVERITY_ORDER: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };
const byName = (a: string, b: string): number => a.localeCompare(b, "en");
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The findings of a run in the order of the page: errors, then warnings, then infos; within each by the name of the target, then
 * by rule, then by ID. Two targets with the same name do not mix.
 */
export function inPageOrder(run: FindingsRun, input: Pick<FinishInput, "workspace" | "index">): FindingItem[] {
  const names = input.index ? targetNamesIn(input.workspace) : null;
  const keyed = run.items.map((item) => {
    const f = item.finding;
    const name = f.target.type === "project" ? "The project" : (names?.(f.target) ?? f.target.id);
    return { item, f, name, target: f.target.type === "project" ? "project" : `${f.target.type}:${f.target.id}` };
  });
  keyed.sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] || byName(a.name, b.name) || byId(a.target, b.target) || byId(a.f.rule, b.f.rule) || byId(a.f.id, b.f.id));
  return keyed.map(({ item }) => item);
}

/**
 * A run as `GET /api/findings` answers it, in the order of the page. Of the open findings of one rule only the first
 * FINDINGS_PER_RULE are whole; of the rest the answer says what they are about (`more`).
 */
export function findingsResponse(run: FindingsRun, input: Pick<FinishInput, "workspace" | "index">): FindingsResponse {
  const findings: Finding[] = [];
  const open = new Map<string, number>();
  const more = new Map<string, NonNullable<FindingsResponse["more"]>[number]>();
  for (const { finding: f } of inPageOrder(run, input)) {
    const n = f.acknowledged ? 0 : (open.get(f.rule) ?? 0) + 1;
    if (n) open.set(f.rule, n);
    if (n <= FINDINGS_PER_RULE) {
      findings.push(f);
      continue;
    }
    const rest = more.get(f.rule);
    if (rest) rest.targets.push(f.target);
    else more.set(f.rule, { rule: f.rule, severity: f.severity, targets: [f.target] });
  }
  return { findings, ...(more.size ? { more: [...more.values()] } : {}), stale: run.stale, notChecked: run.notChecked };
}

/** What `dp check` prints for the findings of one severity that are not acknowledged, in the order found; a group's lines stand where its first such finding does. */
export const checkLines = (items: readonly FindingItem[], severity: FindingSeverity): string[] => linesOf(items.filter((i) => i.finding.severity === severity && !i.finding.acknowledged));

/** The lines of `open` in order, a group's together where its first one stands. For a check on its own, the lines of all it found. */
export function linesOf(open: readonly { line: CheckLine | null }[]): string[] {
  const members = new Map<LineGroup, unknown[]>();
  for (const { line } of open) {
    if (line === null || typeof line === "string") continue;
    const list = members.get(line.group);
    if (list) list.push(line.about);
    else members.set(line.group, [line.about]);
  }
  const out: string[] = [];
  for (const { line } of open) {
    if (line === null) continue;
    if (typeof line === "string") {
      out.push(line);
      continue;
    }
    const about = members.get(line.group);
    if (!about) continue;
    out.push(...line.group.lines(about));
    members.delete(line.group);
  }
  return out;
}

// ------------------------------------------------------------------ the kinds computed from the model alone

/** A relationship as `dp check` names it: "Source → Destination" (an ID for an end that is not in the model). */
export function lineName(idx: Index, r: { sourceId: string; destinationId: string }): string {
  return `${idx.elements.get(r.sourceId)?.name ?? r.sourceId} → ${idx.elements.get(r.destinationId)?.name ?? r.destinationId}`;
}

/** The ends of a relationship that are in the model, as evidence: a text that names the relationship shows their names. */
export const endsAsEvidence = (idx: Index, r: { sourceId: string; destinationId: string }): FindingEvidence[] =>
  [...new Set([r.sourceId, r.destinationId])].filter((id) => idx.elements.has(id)).map((element) => ({ element }));

/** `Flow "Sign in"` or `Diagram "Containers of Shop"`. */
function viewName(ws: Workspace, idx: Index, v: View): string {
  if (ws.views.dynamicViews.includes(v)) return `Flow "${v.title || v.description || v.key}"`;
  const r = parseKey(v.key);
  return `Diagram "${r && validRef(idx, r) ? titleOf(idx, r) : v.title || v.key}"`;
}

/** A target within a sentence: `"API"`, `the relationship "API → Database"`, `the flow "Sign in"`, `the project` (an ID for what the model does not have). */
export function targetText(ws: Workspace, idx: Index, t: ObjectTarget): string {
  if (t.type === "project") return "the project";
  if (t.type === "element") return `"${idx.elements.get(t.id)?.name ?? t.id}"`;
  if (t.type === "relationship") {
    const r = idx.relationships.get(t.id);
    return `the relationship "${r ? lineName(idx, r) : t.id}"`;
  }
  const v = VIEW_LISTS.flatMap((list) => ws.views[list]).find((x) => x.key === t.id);
  const name = v ? viewName(ws, idx, v) : `Diagram "${t.id}"`;
  return `the ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
}

export const CONNECTION_RULES = ["connection/missing-end", "connection/missing-step", "connection/stage-element"] as const satisfies readonly RuleId[];

/**
 * Broken connections: a relationship with an end that is no element, a flow or diagram that names a relationship the model
 * does not have (both also errors of validate.ts, so they carry no line for `dp check`), and a connector stage that names an
 * element the model does not have.
 */
export function brokenConnections(ws: Workspace, idx: Index): ProducerResult {
  const found: Found[] = [];
  for (const r of idx.relationships.values()) {
    for (const [end, id] of [
      ["source", r.sourceId],
      ["destination", r.destinationId],
    ] as const) {
      if (idx.elements.has(id)) continue;
      found.push({
        rule: "connection/missing-end",
        target: { type: "relationship", id: r.id },
        facts: [end],
        title: `The ${end} of "${lineName(idx, r)}" is not in the model`,
        detail: `The relationship "${r.id}" ${end === "source" ? "starts at" : "points to"} the element "${id}", and the model has no element with that ID. Delete the relationship, or give it an end that exists.`,
        evidence: [{ fact: `Missing ${end}: ${id}` }, ...endsAsEvidence(idx, r)],
        restsOn: resting([id]),
        line: null,
      });
    }
  }
  for (const list of VIEW_LISTS) {
    for (const v of ws.views[list]) {
      const missing = new Map<string, string[]>();
      for (const rv of v.relationships) {
        if (idx.relationships.has(rv.id)) continue;
        const steps = missing.get(rv.id) ?? [];
        if (rv.order) steps.push(rv.order);
        missing.set(rv.id, steps);
      }
      if (!missing.size) continue;
      const name = viewName(ws, idx, v);
      const isFlow = list === "dynamicViews";
      for (const [id, steps] of missing) {
        found.push({
          rule: "connection/missing-step",
          target: { type: "diagram", id: v.key },
          facts: [id],
          title: `${name} ${isFlow ? "has a step over" : "names"} a relationship that is not in the model`,
          detail: `${isFlow && steps.length ? `Step ${steps.join(", ")} uses` : "It names"} the relationship "${id}", and the model has no relationship with that ID.`,
          evidence: [{ fact: `Missing relationship: ${id}` }, ...(isFlow && steps.length ? [{ fact: `Step ${steps.join(", ")}` }] : [])],
          restsOn: resting([id]),
          line: null,
        });
      }
    }
  }
  for (const r of idx.relationships.values()) {
    for (const st of getJson<unknown>(r, STAGES_KEY)) {
      if (!isObj(st) || typeof st.elementId !== "string" || !st.elementId || idx.elements.has(st.elementId)) continue;
      const stage = str(st.name) || str(st.id);
      const title = `Stage "${stage}" of "${lineName(idx, r)}" names an element that is not in the model`;
      found.push({
        rule: "connection/stage-element",
        target: { type: "relationship", id: r.id },
        facts: [str(st.id) || str(st.name)],
        title,
        detail: `The stage names the element "${st.elementId}", and the model has no element with that ID, so opening the stage leads nowhere. Choose the element that does this step, or none.`,
        evidence: [{ fact: `Stage: ${stage}` }, { fact: `Missing element: ${st.elementId}` }, ...endsAsEvidence(idx, r)],
        restsOn: resting([st.elementId]),
        line: `${title} (${st.elementId}): the stage leads nowhere.`,
      });
    }
  }
  return { rules: CONNECTION_RULES, found };
}

/** From this many containers and software systems with a line to it, a container or software system is a bottleneck candidate: the rule's limit when a team set none. */
export const BOTTLENECK_DEPENDENTS: number = RULES["structure/bottleneck"].params[0].default;
/** Dependents named in the text; the evidence names them all. */
const NAMED = 5;
/** Lines followed to count who gets to the candidates only through others, over all candidates; past them it is not counted. */
export const BOTTLENECK_STEPS = 5_000_000;
/** Candidates `dp check` prints a line for: a dense model has hundreds, and each is only a suggestion. */
export const BOTTLENECK_LINES = 10;

const bottleneckLines: LineGroup<string> = {
  lines: (open) => {
    const more = open.length - BOTTLENECK_LINES;
    return more > 0 ? [...open.slice(0, BOTTLENECK_LINES), `${more} more bottleneck ${more === 1 ? "candidate is" : "candidates are"} on the Findings page.`] : [...open];
  },
};

/**
 * Structural bottleneck candidates: a container or software system that at least `dependents` (BOTTLENECK_DEPENDENTS) other
 * containers and software systems have a line to. Components are no candidates; a component's line, at either end, counts for its container.
 *
 * What does not count: people; a line inside one container; a line between an element and its own parent or child; a software
 * system when one of its own containers is a dependent already. A line that names a container of a software system is not a
 * line to the system. Chains (who gets there through others, over the same lines) are shown and do not decide.
 */
export function bottlenecks(idx: Index, opts: { maxSteps?: number; dependents?: number } = {}): ProducerResult {
  const budget = { left: opts.maxSteps ?? BOTTLENECK_STEPS };
  const limit = opts.dependents ?? BOTTLENECK_DEPENDENTS;
  /** Container or software system → those with a line to it → how many lines. */
  const into = new Map<string, Map<string, number>>();
  const box = (id: string): string | null => {
    if (!idx.elements.has(id)) return null;
    const kind = idx.kindOf(id);
    return kind === "person" ? null : kind === "component" ? idx.parentOf(id) : id;
  };
  /** The boxes at the ends of a line, when it counts. */
  const countedAt = (r: Pick<Relationship, "sourceId" | "destinationId">): { from: string; to: string } | null => {
    const from = box(r.sourceId);
    const to = box(r.destinationId);
    return from === null || to === null || from === to || idx.parentOf(from) === to || idx.parentOf(to) === from ? null : { from, to };
  };
  for (const r of idx.relationships.values()) {
    const at = countedAt(r);
    if (!at) continue;
    const lines = into.get(at.to) ?? new Map<string, number>();
    lines.set(at.from, (lines.get(at.from) ?? 0) + 1);
    into.set(at.to, lines);
  }
  /** The lines that count, by the box they go to: which ones they are matters only to a reader who may not see all of them. */
  let lineIds: Map<string, string[]> | null = null;
  const linesInto = (id: string): readonly string[] => {
    if (!lineIds) {
      lineIds = new Map([...into.keys()].map((to) => [to, []]));
      for (const r of idx.relationships.values()) lineIds.get(countedAt(r)?.to ?? "")?.push(r.id);
    }
    return lineIds.get(id) ?? [];
  };
  /** Without the software systems that one of these containers is in. */
  const distinct = (ids: readonly string[]): string[] => {
    const parents = new Set(ids.map((id) => idx.parentOf(id)));
    return ids.filter((id) => !parents.has(id));
  };
  const starts = new Set([...into.values()].flatMap((lines) => [...lines.keys()]));
  /** `id` and everything that gets to it over the lines, however many it takes. Null when it takes more steps than are left. */
  const reach = (id: string, steps: { left: number }): string[] | null => {
    const seen = new Set([id]);
    const queue = [id];
    // Done once everything a line starts at was seen: in a dense model that is after a few of them.
    const all = starts.size + (starts.has(id) ? 0 : 1);
    for (let i = 0; i < queue.length && seen.size < all; i++) {
      for (const from of into.get(queue[i]!)?.keys() ?? []) {
        if (--steps.left < 0) return null;
        if (seen.has(from)) continue;
        seen.add(from);
        queue.push(from);
      }
    }
    return queue;
  };

  const name = (id: string): string => idx.elements.get(id)!.name;
  const found: Found[] = [];
  for (const id of idx.elements.keys()) {
    const lines = into.get(id);
    if (!lines || lines.size < limit) continue;
    const direct = distinct([...lines.keys()]).sort((a, b) => byName(name(a), name(b)) || byId(a, b));
    if (direct.length < limit) continue;
    // Those that get there only through others: not one of the direct ones, nor in one of them.
    const isDirect = new Set(direct);
    // Not what it is in, nor what is in it.
    const reached = reach(id, budget)?.filter((x) => x !== id && idx.parentOf(x) !== id && idx.parentOf(id) !== x) ?? null;
    const through = reached === null ? null : distinct(reached).filter((x) => !isDirect.has(x) && !isDirect.has(idx.parentOf(x) ?? "")).length;
    const title = `Many parts depend on "${name(id)}"`;
    const more = direct.length > NAMED ? ` and ${direct.length - NAMED} more` : "";
    const who = `${direct.length} containers and software systems have a line to it: ${direct.slice(0, NAMED).map(name).join(", ")}${more}.`;
    found.push({
      rule: "structure/bottleneck",
      target: { type: "element", id },
      facts: [],
      title,
      detail: `${who} This is a suggested risk, not a proven bug: when it is slow or down, all of them may be. dP suggests a container or software system that ${limit} or more other containers and software systems have a line to; a component's line counts for its container, and people do not count.`,
      evidence: [
        ...direct.map((element) => {
          const n = lines.get(element)!;
          return { element, fact: n === 1 ? "has a line to it" : `has ${n} lines to it` };
        }),
        {
          fact:
            through === null
              ? "Who gets to it only through others was not counted: the model has too many lines"
              : `${through === 0 ? "No other container or software system gets" : through === 1 ? "1 more container or software system gets" : `${through} more containers and software systems get`} to it only through others`,
        },
        { fact: `The rule: ${limit} or more with a line to it` },
      ],
      restsOn: (hides) => ((reached && reach(id, { left: Infinity })) ?? [id]).some((x) => hides.any([x]) || hides.any(linesInto(x))),
      couldNotCheck: [
        "How much traffic the lines carry.",
        "How many copies of it run.",
        "Queues and caches between it and the others that the model does not show.",
        "What longer chains add: those that get to it only through others are counted in the evidence, but only a line to it decides.",
      ],
      line: inGroup(bottleneckLines, `${title}: ${who} A suggested risk, not a proven bug.`),
    });
  }
  return { rules: ["structure/bottleneck"], found };
}

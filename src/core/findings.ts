/**
 * Findings (Wave 6, MOD-19): one shape for everything a check says "needs a look" (`Finding` in src/shared/types.ts).
 *
 * A **producer** reads one version of the model (and, for some, code or stores the caller passes in) and gives a
 * `ProducerResult`: what it found, and what it could not check. `finish` turns the results of all producers into findings:
 * it makes the IDs (ackData.ts), joins the stored acknowledgements (`dp.acks`), works out which acknowledgements are stale
 * and leaves out what the reader may not see. `findingsResponse` sorts them for the API and the page; `checkLines` gives the
 * lines `dp check` prints, in the order the producers found them.
 *
 * An acknowledgement is **stale** only when the check that made its finding ran on that finding and did not find it: its rule
 * is one a result answers for (`rules`), and neither the rule nor the finding was skipped. A rule nobody ran, or one this
 * version of dp does not know, is never a reason to call an acknowledgement stale. One that stands on another object than its
 * finding is about (a file edited by hand) counts for nothing and is always stale.
 *
 * No title, detail, evidence or reason in a finding holds an absolute path; only a line of `dp check` may. Evidence names, by
 * element ID, every element whose name the title or the detail shows: `hidden` is applied to the target and the evidence.
 *
 * Here too are the two kinds computed from the model alone: broken connections and structural bottleneck candidates. The
 * checks that read code, decisions, data access, samples and stored files are in findingChecks.ts, with `computeFindings`,
 * which runs them all on one version.
 *
 * Imports core and shared code only: never cliReports.ts (which imports this module) and nothing of src/assistant.
 */

import { ACKS_KEY, findingId, isAbout, readAcks, ruleOf, type StoredAck } from "./ackData.js";
import { ackHolders } from "./acknowledgements.js";
import { targetNamesIn } from "./comments.js";
import { parseKey, titleOf, validRef } from "./diagrams.js";
import { getJson, STAGES_KEY, type Index } from "./modelEdits.js";
import { elementsOfTarget } from "./targets.js";
import { isObj, str } from "./util.js";
import { VIEW_LISTS, type View, type Workspace } from "./workspace.js";
import { KEY_CODE_RULES, type Finding, type FindingClass, type FindingEvidence, type FindingSeverity, type FindingsResponse, type ObjectTarget, type StaleAcknowledgement } from "../shared/types.js";

// ------------------------------------------------------------------ the rules

export interface FindingRule {
  severity: FindingSeverity;
  class: FindingClass;
  /** What a finding of this rule means, in one sentence. */
  means: string;
}

/**
 * Every rule, with the key facts of its findings in the comment. The rule IDs and the key facts are in people's files (the
 * IDs in `dp.acks`): never change one, or every acknowledgement of the rule goes stale. A key fact is never the text of a
 * finding, a count, a list of people or the ID of another object of the model. "(none)": one finding per target.
 */
export const FINDING_RULES = {
  // ---- code paths of an element or a relationship. Key fact: the path as stored.
  "code/path-hidden": { severity: "warning", class: "computed", means: "A code path is hidden (a name starting with a dot) and dp does not read it, so it maps nothing." },
  "code/path-own-folder": { severity: "warning", class: "computed", means: "A code path lies in the project's own folders, where dp never reads code, so it maps nothing." },
  "code/path-missing": { severity: "warning", class: "computed", means: "A code path does not exist in the code folder." },
  // Target: the container. Key facts: (none).
  "code/unmapped": { severity: "warning", class: "computed", means: "Source files under a container's code paths belong to no component." },

  // ---- key code of an element. Key facts: the entry's path, and its name ("" when it has none).
  [KEY_CODE_RULES.fileMissing]: { severity: "warning", class: "computed", means: "A key code file is not in the code any more." },
  [KEY_CODE_RULES.nameMissing]: { severity: "warning", class: "computed", means: "A key code name is not in its file any more; the file is still there." },
  [KEY_CODE_RULES.outsidePaths]: { severity: "warning", class: "computed", means: "A key code file is not under the element's code paths any more." },

  // ---- decisions. Target: the project. First key fact: the decision's file name without its number (applying a draft can renumber it),
  // or with it where two decisions have the same name.
  // Second: the ID in "About", as written. Nothing in the model has that ID, so nothing can rename it.
  "decision/about-gone": { severity: "warning", class: "computed", means: "A decision is about an object that is no longer in the model." },
  // Second, for both: the path of the link as written.
  "decision/link-missing": { severity: "warning", class: "computed", means: "A decision links to a code file that does not exist in the code folder." },
  "decision/link-own-folder": { severity: "warning", class: "computed", means: "A decision links to a file in the project's own folders, which dp does not open as code." },
  // Second: the ID of the checklist item, as written.
  "decision/assumption-gone": { severity: "warning", class: "computed", means: "A decision cites an assumption that is not in the checklist." },

  // ---- data access. Target: the element that holds the data. Key fact: the name of the data.
  "data/sensitive-delete": { severity: "warning", class: "computed", means: "People can delete sensitive data, on their own line or through what they can reach." },
  "data/nobody-creates": { severity: "warning", class: "computed", means: "Lines read, update or delete data that no line creates." },
  // Target: the relationship. Key fact: the name of the data.
  "data/not-listed": { severity: "warning", class: "computed", means: "A line names data that neither of its ends lists." },
  // Target: the project. Key facts: (none).
  "data/check-skipped": { severity: "warning", class: "computed", means: "The model is too large for the check of who can delete sensitive data, so nothing was checked." },

  // ---- samples. Target: the relationship or the flow. Key facts: "sample" for a relationship's own; "stage" and the stage's ID;
  // "step" and the sha1 of the sample for a flow step (a step's number changes when another step goes).
  "sample/too-long": { severity: "warning", class: "computed", means: "A stored sample is longer than dp takes." },

  // ---- attachments. Target: the project. Key fact: the file's hash.
  "attachment/unused": { severity: "warning", class: "computed", means: "A stored file is not used by anything." },
  "attachment/missing": { severity: "warning", class: "computed", means: "Something refers to an attached file that is not in the store." },
  // Key facts: (none).
  "attachment/store-near-cap": { severity: "warning", class: "computed", means: "The stored files take most of what a project may hold." },

  // ---- broken connections. The errors are also problems of `dp check` (validate.ts) and cannot be acknowledged.
  // Target: the relationship. Key fact: "source" or "destination".
  "connection/missing-end": { severity: "error", class: "computed", means: "A relationship starts or ends at an element that is not in the model." },
  // Target: the diagram or flow. Key fact: the relationship's ID as written. Nothing in the model has that ID.
  "connection/missing-step": { severity: "error", class: "computed", means: "A flow or a diagram names a relationship that is not in the model." },
  // Target: the relationship. Key fact: the stage's ID (its name when a hand-edited stage has no ID).
  "connection/stage-element": { severity: "info", class: "computed", means: "A stage of a relationship names an element that is not in the model, so the stage leads nowhere." },

  // ---- structure. Target: the container or software system. Key facts: (none), so an acknowledgement stays while who depends on it changes.
  "structure/bottleneck": {
    severity: "info",
    class: "heuristic",
    means: "Many containers or software systems have a line to one container or software system: a suggested risk, not a proven bug.",
  },
} as const satisfies Record<string, FindingRule>;

export type RuleId = keyof typeof FINDING_RULES;

/** Whether a finding may be acknowledged: an error may not, it must be fixed. */
export const canAcknowledge = (f: Pick<Finding, "severity">): boolean => f.severity !== "error";

// ------------------------------------------------------------------ what a producer gives

/** What makes a finding the same finding on the next run. */
export interface FindingKey {
  rule: RuleId;
  target: ObjectTarget;
  /** The rule's key facts, in the order FINDING_RULES names them. */
  facts: readonly string[];
}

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
  couldNotCheck?: string[];
  /** What `dp check` prints (it may hold an absolute path; nothing else here may); null when it prints nothing for it. */
  line: CheckLine | null;
}

export interface ProducerResult {
  /** The rules this producer answers for: it found every finding of them there is, apart from what it says it skipped. */
  rules: readonly RuleId[];
  /** In the order `dp check` prints them. */
  found: Found[];
  /**
   * Rules that did not run this time, or not on everything (one of several files could not be read: `found` then holds what the rest
   * gave), and why, in a sentence for people with no absolute path. No acknowledgement of such a rule is called stale.
   */
  notRun?: { rules: readonly RuleId[]; reason: string }[];
  /** Single findings it could not tell about: neither found nor gone. */
  skipped?: FindingKey[];
}

// ------------------------------------------------------------------ from results to findings

export interface FindingItem {
  finding: Finding;
  line: CheckLine | null;
}

export interface FindingsRun {
  /** In the order found: the order of `dp check`. */
  items: FindingItem[];
  stale: StaleAcknowledgement[];
  /** What was not checked, or not all of it: the rules of each reason together, in the order of the checks. */
  notChecked: { rules: string[]; reason: string }[];
}

export interface FinishInput {
  /** The version of the model the results are about. */
  workspace: Workspace;
  /** Its index; null when it cannot be built (two objects share an ID): then only the project's acknowledgements are known and none is stale. */
  index: Index | null;
  /** Element IDs the reader may not see (Wave 19); empty until then. */
  hidden?: ReadonlySet<string>;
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

/**
 * Whether the reader may not see something about `target` that names the elements `named`: the target itself, an end of its
 * relationship, the element its diagram is about, or a named element is hidden or lies inside a hidden one. A model that
 * cannot be indexed cannot say what a target is about: hidden then, as src/core/notices.ts has it.
 */
function hiddenTest(ws: Workspace, idx: Index | null, hidden: ReadonlySet<string>): (target: ObjectTarget, named?: readonly string[]) => boolean {
  if (!hidden.size) return () => false;
  if (!idx) return () => true;
  const isHidden = (id: string): boolean => idx.ancestors(id).some((a) => hidden.has(a));
  return (target, named = []) => [...elementsOfTarget(ws, idx, target), ...named].some(isHidden);
}

/**
 * The findings of one run: with their IDs, the acknowledgements joined by ID, what is hidden left out, and the stale
 * acknowledgements: the finding is gone, or it is about another object than the one they stand on.
 */
export function finish(results: readonly ProducerResult[], input: FinishInput): FindingsRun {
  const { workspace: ws, index: idx } = input;
  const isHidden = hiddenTest(ws, idx, input.hidden ?? new Set());

  const acks: { ack: StoredAck; target: ObjectTarget }[] = [];
  for (const { holder, target } of ackHolders(ws, idx)) {
    if (holder.properties?.[ACKS_KEY] === undefined) continue;
    for (const ack of readAcks(holder)) acks.push({ ack, target });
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
    if (
      isHidden(
        f.target,
        f.evidence.flatMap((e) => (e.element === undefined ? [] : [e.element])),
      )
    )
      continue;
    const rule: FindingRule = FINDING_RULES[f.rule];
    const finding: Finding = { id, rule: f.rule, target: f.target, severity: rule.severity, class: rule.class, outcome: "found", title: f.title, detail: f.detail, evidence: f.evidence };
    if (f.couldNotCheck?.length) finding.couldNotCheck = f.couldNotCheck;
    const ack = canAcknowledge(finding) ? ackOf.get(id) : undefined;
    if (ack) finding.acknowledged = { reason: ack.reason, ...(ack.by === undefined ? {} : { by: ack.by }), date: ack.date };
    items.push({ finding, line: f.line });
  }
  for (const k of results.flatMap((r) => r.skipped ?? [])) known.add(idFor(k));

  const notRun = results.flatMap((r) => r.notRun ?? []);
  const ran = new Set<string>(results.flatMap((r) => r.rules));
  for (const n of notRun) for (const rule of n.rules) ran.delete(rule);
  const stale: StaleAcknowledgement[] = [];
  if (idx) {
    for (const { ack, target } of acks) {
      const rule = ruleOf(ack.finding);
      if (isHidden(target) || (!misplaced.has(ack) && (known.has(ack.finding) || !ran.has(rule)))) continue;
      stale.push({ finding: ack.finding, reason: ack.reason, ...(ack.by === undefined ? {} : { by: ack.by }), date: ack.date, rule, target });
    }
  }
  const byReason = new Map<string, Set<string>>();
  for (const n of notRun) {
    const rules = byReason.get(n.reason) ?? new Set<string>();
    for (const r of n.rules) rules.add(r);
    byReason.set(n.reason, rules);
  }
  return { items, stale, notChecked: [...byReason].map(([reason, rules]) => ({ rules: [...rules], reason })) };
}

const SEVERITY_ORDER: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };
const byName = (a: string, b: string): number => a.localeCompare(b, "en");
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A run as `GET /api/findings` answers it: errors, then warnings, then infos; within each by the name of the target, then by
 * rule, then by ID. Two targets with the same name do not mix.
 */
export function findingsResponse(run: FindingsRun, input: Pick<FinishInput, "workspace" | "index">): FindingsResponse {
  const names = input.index ? targetNamesIn(input.workspace) : null;
  const keyed = run.items.map(({ finding: f }) => ({
    f,
    name: f.target.type === "project" ? "The project" : (names?.(f.target) ?? f.target.id),
    target: f.target.type === "project" ? "project" : `${f.target.type}:${f.target.id}`,
  }));
  keyed.sort((a, b) => SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] || byName(a.name, b.name) || byId(a.target, b.target) || byId(a.f.rule, b.f.rule) || byId(a.f.id, b.f.id));
  return { findings: keyed.map((k) => k.f), stale: run.stale, notChecked: run.notChecked };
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

/** The producers that need nothing but the model, in the order `dp check` prints them. */
export function modelFindings(ws: Workspace, idx: Index): ProducerResult[] {
  return [brokenConnections(ws, idx), bottlenecks(idx)];
}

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
        line: `${title} (${st.elementId}): the stage leads nowhere.`,
      });
    }
  }
  return { rules: ["connection/missing-end", "connection/missing-step", "connection/stage-element"], found };
}

/** From this many containers and software systems with a line to it, a container or software system is a bottleneck candidate. */
export const BOTTLENECK_DEPENDENTS = 4;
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
 * Structural bottleneck candidates: a container or software system that at least BOTTLENECK_DEPENDENTS other containers and
 * software systems have a line to. Components are no candidates; a component's line, at either end, counts for its container.
 *
 * What does not count: people; a line inside one container; a line between an element and its own parent or child; a software
 * system when one of its own containers is a dependent already. A line that names a container of a software system is not a
 * line to the system. Chains (who gets there through others, over the same lines) are shown and do not decide.
 */
export function bottlenecks(idx: Index, opts: { maxSteps?: number } = {}): ProducerResult {
  let steps = opts.maxSteps ?? BOTTLENECK_STEPS;
  /** Container or software system → those with a line to it → how many lines. */
  const into = new Map<string, Map<string, number>>();
  const box = (id: string): string | null => {
    if (!idx.elements.has(id)) return null;
    const kind = idx.kindOf(id);
    return kind === "person" ? null : kind === "component" ? idx.parentOf(id) : id;
  };
  for (const r of idx.relationships.values()) {
    const from = box(r.sourceId);
    const to = box(r.destinationId);
    if (from === null || to === null || from === to || idx.parentOf(from) === to || idx.parentOf(to) === from) continue;
    const lines = into.get(to) ?? new Map<string, number>();
    lines.set(from, (lines.get(from) ?? 0) + 1);
    into.set(to, lines);
  }
  /** Without the software systems that one of these containers is in. */
  const distinct = (ids: readonly string[]): string[] => {
    const parents = new Set(ids.map((id) => idx.parentOf(id)));
    return ids.filter((id) => !parents.has(id));
  };
  const starts = new Set([...into.values()].flatMap((lines) => [...lines.keys()]));
  /** Everything that gets to `id` over the lines, however many it takes; not what `id` is in, nor what is in it. Null when it takes too many steps. */
  const reach = (id: string): string[] | null => {
    const seen = new Set([id]);
    const queue = [id];
    // Done once everything a line starts at was seen: in a dense model that is after a few of them.
    const all = starts.size + (starts.has(id) ? 0 : 1);
    for (let i = 0; i < queue.length && seen.size < all; i++) {
      for (const from of into.get(queue[i]!)?.keys() ?? []) {
        if (--steps < 0) return null;
        if (seen.has(from)) continue;
        seen.add(from);
        queue.push(from);
      }
    }
    return queue.filter((x) => x !== id && idx.parentOf(x) !== id && idx.parentOf(id) !== x);
  };

  const name = (id: string): string => idx.elements.get(id)!.name;
  const found: Found[] = [];
  for (const id of idx.elements.keys()) {
    const lines = into.get(id);
    if (!lines || lines.size < BOTTLENECK_DEPENDENTS) continue;
    const direct = distinct([...lines.keys()]).sort((a, b) => byName(name(a), name(b)) || byId(a, b));
    if (direct.length < BOTTLENECK_DEPENDENTS) continue;
    // Those that get there only through others: not one of the direct ones, nor in one of them.
    const isDirect = new Set(direct);
    const reached = reach(id);
    const through = reached === null ? null : distinct(reached).filter((x) => !isDirect.has(x) && !isDirect.has(idx.parentOf(x) ?? "")).length;
    const title = `Many parts depend on "${name(id)}"`;
    const more = direct.length > NAMED ? ` and ${direct.length - NAMED} more` : "";
    const who = `${direct.length} containers and software systems have a line to it: ${direct.slice(0, NAMED).map(name).join(", ")}${more}.`;
    found.push({
      rule: "structure/bottleneck",
      target: { type: "element", id },
      facts: [],
      title,
      detail: `${who} This is a suggested risk, not a proven bug: when it is slow or down, all of them may be. dp suggests a container or software system that ${BOTTLENECK_DEPENDENTS} or more other containers and software systems have a line to; a component's line counts for its container, and people do not count.`,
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
        { fact: `The rule: ${BOTTLENECK_DEPENDENTS} or more with a line to it` },
      ],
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

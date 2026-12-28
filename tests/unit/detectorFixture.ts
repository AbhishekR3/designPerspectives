/** Small models for the tests of the detectors about data, run time and security (Wave 8b): boxes, lines and flows as a file has them, every check run over them with presets on, and what an acknowledgement of a finding goes through. */

import { expect } from "vitest";
import { acknowledgeFinding } from "../../src/core/acknowledgements.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { computeFindings, type ComputedFindings, type FindingsInput } from "../../src/core/findingChecks.js";
import { checkLines, statesOf, type FindingsRun } from "../../src/core/findings.js";
import { buildIndex, type Index } from "../../src/core/modelEdits.js";
import { ruleContext } from "../../src/core/rules/context.js";
import { ruleChecks } from "../../src/core/rules/index.js";
import { changeRules, readRules } from "../../src/core/rules/settings.js";
import { toWorkspace, type Workspace } from "../../src/core/workspace.js";
import { DEFAULT_PRESETS, PRESET_IDS, presetsOf, type PresetId, type RuleId, type RuleParamValue, type RulesChange, type RulesSettings } from "../../src/shared/rules.js";
import type { Finding } from "../../src/shared/types.js";

export type Obj = Record<string, unknown>;

// ------------------------------------------------------------------ a model

/** Properties of dp: a text as it is, anything else as JSON (`{archType: "database"}` is `dp.archType`). */
export const dp = (props: Obj): { properties: Obj } => ({
  properties: Object.fromEntries(Object.entries(props).map(([key, value]) => [`dp.${key}`, typeof value === "string" ? value : JSON.stringify(value)])),
});

/** A box named after its ID in capitals; `props` are properties of dp. */
export const box = (id: string, props: Obj = {}, more: Obj = {}): Obj => ({ id, name: id.toUpperCase(), ...dp(props), ...more });
/** A software system or a person from outside. */
export const outside = (id: string, more: Obj = {}): Obj => box(id, {}, { location: "External", ...more });
/** A software system with these containers: a line to it does not say which of them it is about. */
export const system = (id: string, ...containers: string[]): Obj => box(id, {}, { containers: containers.map((c) => box(c)) });
/** A container that holds this data, with this symbol. */
export const store = (id: string, archType: string, data: readonly (string | Obj)[], more: Obj = {}): Obj =>
  box(id, { archType, data: data.map((d) => (typeof d === "string" ? { name: d, kind: "table" } : d)) }, more);

/** What a line does with data: the letters of each name. "old" is a write of an older dp, which had no letters. */
export const letters = (access: Record<string, string>): Obj[] =>
  Object.entries(access).map(([asset, ops]) => (ops === "old" ? { asset, mode: "write" } : { asset, mode: /[CUD]/.test(ops) ? "write" : "read", ops }));

/** A line; its ID is `<from>--<to>`, numbered when there are more. */
export const line = (from: string, to: string, access: Record<string, string> = {}, more: Obj = {}, props: Obj = {}): Obj => ({
  sourceId: from,
  destinationId: to,
  ...dp({ ...(Object.keys(access).length ? { "data.access": letters(access) } : {}), ...props }),
  ...more,
});

/** A flow over these lines, one step each; `reply: <line>` is the answer to a step. */
export const flow = (key: string, steps: readonly (string | { reply: string })[]): Obj => ({
  key,
  title: key.toUpperCase(),
  elements: [],
  relationships: steps.map((s, i) => ({ id: typeof s === "string" ? s : s.reply, order: String(i + 1), ...(typeof s === "string" ? {} : { response: true }) })),
});

/** What a model is made of. `containers` are those of the system "shop"; `systems` come after it. */
export interface Parts {
  people?: Obj[];
  containers?: Obj[];
  systems?: Obj[];
  lines?: Obj[];
  flows?: Obj[];
}

/** The model with each line at its source, as the file has them. */
export function model({ people = [], containers = [], systems = [], lines = [], flows = [] }: Parts): Workspace {
  const taken = new Map<string, number>();
  const at = new Map<unknown, Obj[]>();
  for (const l of lines) {
    const base = `${String(l.sourceId)}--${String(l.destinationId)}`;
    const n = (taken.get(base) ?? 0) + 1;
    taken.set(base, n);
    const list = at.get(l.sourceId) ?? [];
    at.set(l.sourceId, list);
    list.push({ id: n > 1 ? `${base}-${n}` : base, description: `Does ${n}`, ...l });
  }
  const withLines = (e: Obj): Obj => ({
    ...e,
    relationships: at.get(e.id) ?? [],
    ...(e.containers ? { containers: (e.containers as Obj[]).map(withLines) } : {}),
    ...(e.components ? { components: (e.components as Obj[]).map(withLines) } : {}),
  });
  const shop = box("shop", {}, { containers });
  const ws = toWorkspace({ name: "Detectors", model: { people: people.map(withLines), softwareSystems: [shop, ...systems].map(withLines) }, views: { dynamicViews: flows } });
  const known = buildIndex(ws).relationships.size;
  if (known !== lines.length) throw new Error(`The model has ${known} of ${lines.length} lines: one starts at a box that is not there.`);
  return ws;
}

/** The model with a line somewhere else that has data letters, so the lines without them are not all there is. */
export const lettersElsewhere = (parts: Parts): Parts => ({
  ...parts,
  containers: [...(parts.containers ?? []), box("far"), store("away", "service", ["else"])],
  lines: [...(parts.lines ?? []), line("far", "away", { else: "R" })],
});

// ------------------------------------------------------------------ one problem for each rule

/** Calls over HTTPS from each box to the next one. */
export const calls = (...ids: string[]): Obj[] => ids.slice(1).map((to, i) => line(ids[i] ?? "", to, {}, { technology: "HTTPS" }));
/** The IDs of the lines from each box to the next one. */
export const way = (...ids: string[]): string[] => ids.slice(1).map((to, i) => `${ids[i]}--${to}`);
/** This many lines from one box to the other. */
export const times = (n: number, from: string, to: string): Obj[] => Array.from({ length: n }, () => line(from, to));
/** Containers with nothing to say about them. */
export const boxes = (...ids: string[]): Obj[] => ids.map((id) => box(id));
/** A queue with these topics. */
export const queue = (id: string, ...topics: string[]): Obj =>
  store(
    id,
    "queue",
    topics.map((name) => ({ name, kind: "topic" })),
  );
/** A database with the table "cards", which is sensitive. */
export const cardsDb: Obj = store("db", "database", [{ name: "cards", kind: "table", sensitive: true }]);
export const ordersDb: Obj = store("db", "database", ["orders"]);

/** For each rule a small model where it finds one problem. */
export const PROBLEM = {
  "data/several-writers": { containers: [...boxes("api", "job"), ordersDb], lines: [line("api", "db", { orders: "C" }), line("job", "db", { orders: "UD" })] },
  "data/shared-database": { containers: [...boxes("api", "job"), ordersDb], lines: [line("api", "db", { orders: "C" }), line("job", "db", { orders: "U" })] },
  "data/sensitive-readers": { people: boxes("ana"), containers: [...boxes("api"), cardsDb], lines: [line("ana", "api"), line("api", "db", { cards: "CR" })] },
  "runtime/chatty-pair": { containers: boxes("a", "b"), lines: [...times(3, "a", "b"), ...times(2, "b", "a")] },
  "runtime/long-chain": { containers: boxes("a", "b", "c", "d", "e"), lines: calls("a", "b", "c", "d", "e"), flows: [flow("buy", way("a", "b", "c", "d", "e"))] },
  "runtime/event-loop": { containers: [...boxes("a", "b"), queue("bus", "t1", "t2")], lines: [line("a", "bus", { t1: "C", t2: "R" }), line("b", "bus", { t1: "R", t2: "C" })] },
  "runtime/unread-topic": { containers: [...boxes("a", "b"), queue("bus", "t1", "t2")], lines: [line("a", "bus", { t1: "C" }), line("b", "bus", { t2: "R" })] },
  "security/external-facing": { people: [outside("ana")], containers: boxes("web"), lines: [line("ana", "web", {}, { technology: "HTTPS" })] },
  "security/unencrypted-sensitive": { containers: [...boxes("api"), cardsDb], lines: [line("api", "db", { cards: "R" }, { technology: "HTTP" })] },
} satisfies Partial<Record<RuleId, Parts>>;
export type DetectorId = keyof typeof PROBLEM;
export const DETECTORS = Object.keys(PROBLEM) as DetectorId[];

// ------------------------------------------------------------------ the checks

/** The rules of a project where somebody made this change on the Rules page. */
export function rulesAfter(change: RulesChange | null): RulesSettings {
  const sidecar = emptySidecar();
  if (change) changeRules(sidecar, change);
  return readRules(sidecar);
}

/** Only these presets are on. */
export const only = (...presets: PresetId[]): RulesSettings => rulesAfter({ presets: Object.fromEntries(PRESET_IDS.map((p) => [p, presets.includes(p)])) });

/** Only the first preset that has the rule is on, with these limits of the rule. */
export function ruleOn(rule: RuleId, params: Record<string, RuleParamValue> = {}): RulesSettings {
  const [preset] = presetsOf(rule);
  return rulesAfter({
    presets: Object.fromEntries([...DEFAULT_PRESETS.map((p): [string, boolean] => [p, false]), [preset ?? "", true]]),
    ...(Object.keys(params).length ? { overrides: { [rule]: { params } } } : {}),
  });
}

/** Every check over the model, as `dp check` runs them; there are no files here, only the model. */
export function run(workspace: Workspace, rules: RulesSettings, over: Partial<FindingsInput> = {}): ComputedFindings {
  const none = { problem: "There are no files here." };
  return computeFindings({ workspace, decisions: [], index: buildIndex(workspace), rules, tagGroups: [], characteristics: [], code: none, scan: none, attachments: none, checklist: none, ...over });
}

/** What one rule says about a model. */
export interface Said {
  found: Finding[];
  /** The ID of what each finding is about. */
  targets: string[];
  /** What `dp check` prints for them. */
  lines: string[];
  /** Why it could not look at all of it. */
  notChecked: string[];
  /** The acknowledgements that are stale. */
  stale: string[];
}
export const NOTHING: Said = { found: [], targets: [], lines: [], notChecked: [], stale: [] };

export function saidBy(r: FindingsRun, rule: RuleId): Said {
  const items = r.items.filter((i) => i.finding.rule === rule);
  const found = items.map((i) => i.finding);
  return {
    found,
    targets: found.map((f) => (f.target.type === "project" ? "project" : f.target.id)),
    lines: checkLines(items, found[0]?.severity ?? "warning"),
    notChecked: r.notChecked.filter((n) => n.rules.includes(rule)).map((n) => n.reason),
    stale: r.stale.filter((s) => s.rule === rule).map((s) => s.finding),
  };
}

/** What `rule` says about a model, with these limits. */
export const ask = (rule: RuleId, parts: Parts, params: Record<string, RuleParamValue> = {}): Said => saidBy(run(model(parts), ruleOn(rule, params)), rule);

/** The findings a rule skipped: what it could not tell, by their target and their key facts. */
export function skippedBy(rule: RuleId, parts: Parts): string[] {
  const workspace = model(parts);
  const ctx = ruleContext({ workspace, index: buildIndex(workspace), decisions: [], tagGroups: [], review: { problem: "Not here." }, state: statesOf(ruleOn(rule)) });
  const check = ruleChecks(ctx).find((c) => c.rules.includes(rule))!;
  return (check.run().skipped ?? []).map((k) => [k.target.type === "project" ? "project" : k.target.id, ...k.facts].join(": "));
}

// ------------------------------------------------------------------ an acknowledgement

type Change = (idx: Index, ws: Workspace) => void;
const changed = (ws: Workspace, change: Change): Workspace => {
  const copy = structuredClone(ws);
  change(buildIndex(copy), copy);
  return copy;
};

/**
 * What the rule finds in its smallest problem is acknowledged: it is silent then, and its acknowledgement is stale once `mend` took the problem away,
 * and not before: not while the rule is off, nor while it cannot look (after each change of `blind`, which it has to say).
 */
export function expectAcknowledgeable(rule: DetectorId, { mend, blind = [] }: { mend: Change; blind?: readonly Change[] }): void {
  const on = ruleOn(rule);
  const ws = model(PROBLEM[rule]);
  const before = saidBy(run(ws, on), rule);
  expect(before.found.length, "found").toBeGreaterThan(0);
  const ids = before.found.map((f) => f.id).sort();
  const known = changed(ws, (idx, copy) => {
    for (const f of before.found) acknowledgeFinding(copy, idx, f.target, { finding: f.id, reason: "Known.", by: "Ann", date: "2026-12-23" });
  });

  const silent = saidBy(run(known, on), rule);
  expect(silent.found.map((f) => f.acknowledged?.reason)).toEqual(ids.map(() => "Known."));
  expect(silent.lines).toEqual([]);
  expect(silent.stale).toEqual([]);

  const mended = changed(known, mend);
  const after = saidBy(run(mended, on), rule);
  expect(after.found).toEqual([]);
  expect(after.stale.sort()).toEqual(ids);

  for (const ofIt of [known, mended]) expect(saidBy(run(ofIt, only()), rule), "while it is off").toEqual(NOTHING);

  for (const [i, change] of blind.entries()) {
    const unseen = saidBy(run(changed(known, change), on), rule);
    expect(unseen.found, `while it cannot look (${i})`).toEqual([]);
    expect(unseen.notChecked, `while it cannot look (${i})`).toHaveLength(1);
    expect(unseen.stale, `while it cannot look (${i})`).toEqual([]);
  }
}

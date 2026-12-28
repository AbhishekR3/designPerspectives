/**
 * The plan of a talk (Wave 20, COD-13): which parts of the main model BMO goes through with a person, one round for each, and how many
 * questions it may ask in each. No LLM: `talkFacts` reads the model and the last scan of the code, and `planTalk` decides from what it
 * read. The same facts give the same plan.
 *
 * - The order is the one of the model, from the outside in: a system, then each of its containers with the components that matter in it,
 *   then the next system. A part that a person added stands after the round of the part it is in, or at the end when that has none.
 * - A part is tangled when something about it does not explain itself (`BmoTalkTangle`). Each such thing gives its round one more
 *   question.
 * - When there are more parts than rounds, the systems come first, then the containers, then the components: what has no round is
 *   listed, and a person can add it.
 * - A person whose role has a "Cannot see" list gets a plan from what they see of the model alone: nothing of the scan, which reads all
 *   of the code, so a number of files is null and never 0.
 */

import { measureModel } from "../core/metrics.js";
import { stepsDone } from "../core/connectors.js";
import { keyCodeEntriesOf } from "../core/keyCode.js";
import { buildIndex, ModelError, storedCodePaths, type Index } from "../core/modelEdits.js";
import { trimEndSlashes } from "../core/util.js";
import { compileGlob, globMatches } from "../import/globs.js";
import { openOnly } from "../import/openOnly.js";
import { readEvidence } from "../import/scan.js";
import { unmappedCode } from "../import/unmappedCode.js";
import { talkWhy, TALK_COMPONENT, TALK_ONLY_MAIN, type TalkWhy } from "../shared/talkWords.js";
import { saysNothing } from "../shared/text.js";
import { BMO_TALK_LIMITS, type BmoTalk, type BmoTalkKind, type BmoTalkRound, type BmoTalkTangle } from "../shared/types.js";
import { fileGate } from "./fileGate.js";
import type { BmoEnv } from "./runTask.js";

/** One part that can have a round: a software system of the project's own, or a container or component in one. */
export interface TalkPart extends TalkWhy {
  id: string;
  name: string;
  /** The part it is in; a system is in none. */
  parent?: string;
}

/** All that a plan is made from. Plain data. */
export interface TalkFacts {
  /** In the order of the model, each part right before what is in it. */
  parts: readonly TalkPart[];
  /** Folders (and single files) of the code that no part of the model has, those with the most files first; null: not known. */
  unread: string[] | null;
  scan: BmoTalk["scan"];
}

/** What a person did to the plan. */
export interface TalkByPerson {
  /** Parts they added, by ID, the first added first. */
  added: readonly string[];
  skipped?: readonly string[];
  /** Parts that have been asked about: they keep their round when the plan would not make one now. */
  asked?: readonly string[];
}

/** A round as the plan has it: what a talk holds of it (its turns, its state) is the store's. */
export type PlannedRound = Pick<BmoTalkRound, "id" | "name" | "kind" | "parent" | "why" | "by" | "counts" | "tangles" | "cap" | "deeper"> & { skipped: boolean };
export interface TalkPlan {
  rounds: PlannedRound[];
  /** Parts that would have a round if the plan made more. */
  listed: BmoTalk["listed"];
}

/** Folders that the plan names as read by no round. */
export const UNREAD_MAX = 20;

const KINDS: Partial<Record<string, BmoTalkKind>> = { softwareSystem: "system", container: "container", component: "component" };
const LEVEL = { system: "system", container: "container", component: "component" } as const;

// ------------------------------------------------------------------ the facts

/** A stored code path as the scan names files; "." for the whole code folder. */
const cleaned = (codePath: string): string => trimEndSlashes(codePath.replace(/^\.\/+/, "")) || ".";

/** `rel` and every folder above it, the nearest first, "." last. */
function* withParents(rel: string): Generator<string> {
  let at = rel;
  while (at) {
    yield at;
    at = at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "";
  }
  yield ".";
}

/**
 * What the plan goes by, from the main model as the person sees it (`env.view`) and the last scan. Reads the files of the scan and the
 * import's settings, opens no code and writes nothing. `ModelError` for a view that is not the main model.
 */
export function talkFacts(env: Pick<BmoEnv, "project" | "view" | "sight">): TalkFacts {
  if (env.view.ref !== "main") throw new ModelError(TALK_ONLY_MAIN);
  const idx = buildIndex(env.view.src.workspace);
  const ids = ownParts(idx);
  const code = env.sight ? null : codeFacts(env, idx);
  const cycles = cyclesOf(idx);
  const lines = linesOf(idx);
  const parts = ids.map((id): TalkPart => {
    const el = idx.el(id);
    const parent = idx.parentOf(id);
    const paths = storedCodePaths(el).length;
    const [crossing, unlabelled, loop] = [lines.crossing.get(id) ?? 0, lines.unlabelled.get(id) ?? 0, cycles.get(id)];
    const tangles: BmoTalkTangle[] = [];
    if (loop !== undefined) tangles.push("cycle");
    // Where the model has no components, all of the code is in none, and that is no riddle.
    if (code?.unmapped.has(id) && idx.childrenOf(id).length) tangles.push("unmapped-code");
    if (unlabelled) tangles.push("unlabelled-lines");
    if (paths && ![id, ...idx.descendants(id)].some((x) => keyCodeEntriesOf(idx.el(x)).length)) tangles.push("no-key-code");
    return {
      id,
      name: el.name,
      kind: KINDS[idx.kindOf(id)]!,
      ...(parent ? { parent } : {}),
      children: idx.childrenOf(id).length,
      lines: crossing,
      files: code ? (code.files.get(id) ?? 0) : null,
      code: paths,
      loop: loop ?? 0,
      unlabelled,
      tangles,
    };
  });
  return { parts, unread: code?.unread ?? null, scan: env.sight ? "not-shown" : code ? "used" : "none" };
}

/** The project's own systems with all that is in them, each part right before what is in it. */
function ownParts(idx: Index): string[] {
  const out: string[] = [];
  const add = (id: string): void => {
    out.push(id);
    idx.childrenOf(id).forEach(add); // three levels, never deeper
  };
  for (const id of idx.elements.keys()) if (idx.kindOf(id) === "softwareSystem" && !idx.isExternal(id)) add(id);
  return out;
}

/** Each part in a loop, with the number of the other parts in it. */
function cyclesOf(idx: Index): Map<string, number> {
  const { levels } = measureModel(idx);
  const out = new Map<string, number>();
  for (const level of Object.values(LEVEL)) {
    const size = new Map(levels[level].cycles.map((c) => [c.id, c.members.length]));
    for (const r of levels[level].rows) if (r.cycle !== null) out.set(r.id, (size.get(r.cycle) ?? 1) - 1);
  }
  return out;
}

/**
 * For each element: the relationships that leave it (one end is it or in it, and the other is not) and those between others of which
 * it does a step, each once; and those that say nothing about what flows, of the ones its round looks at: a line inside one of its own
 * parts belongs to the round of that part.
 */
function linesOf(idx: Index): { crossing: Map<string, number>; unlabelled: Map<string, number> } {
  const crossing = new Map<string, number>();
  const unlabelled = new Map<string, number>();
  const count = (map: Map<string, number>, id: string): void => void map.set(id, (map.get(id) ?? 0) + 1);
  for (const r of idx.relationships.values()) {
    if (!idx.elements.has(r.sourceId) || !idx.elements.has(r.destinationId)) continue;
    const [a, b] = [idx.ancestors(r.sourceId), idx.ancestors(r.destinationId)];
    const both = a.filter((id) => b.includes(id));
    const one = new Set([...a, ...b, ...stepsDone(idx, r).flatMap((s) => idx.ancestors(s.by))].filter((id) => !both.includes(id)));
    for (const id of one) count(crossing, id);
    // The nearest part that holds both ends draws the line between its own parts.
    if (saysNothing(r.description)) for (const id of [...one, ...nearest(idx, both)]) count(unlabelled, id);
  }
  return { crossing, unlabelled };
}

/** The innermost of some parts that are in each other. */
const nearest = (idx: Index, ids: readonly string[]): string[] => {
  const inner = ids.reduce<string | null>((best, id) => (best === null || idx.ancestors(id).length > idx.ancestors(best).length ? id : best), null);
  return inner === null ? [] : [inner];
};

interface CodeFacts {
  /** Part → its source files with those of what is in it. */
  files: Map<string, number>;
  /** Containers with source files that no component maps. */
  unmapped: Set<string>;
  unread: string[];
}

/** What the last scan says of the code; null without one, or when dp cannot tell which files are closed. For a person who sees everything only. */
function codeFacts(env: Pick<BmoEnv, "project" | "view">, idx: Index): CodeFacts | null {
  const evidence = readEvidence(env.project.root);
  if (!evidence) return null;
  const rules = fileGate({ project: env.project, view: env.view });
  if ("problem" in rules) return null;
  const ignored = rules.ignore.filter((g) => !g.includes(":")).map((g) => compileGlob(g));
  const sources = openOnly(evidence, rules.intake).facts.flatMap((f) => (f.level === "c4" && f.kind === "source-file" && !ignored.some((g) => globMatches(g, f.path)) ? [f.path] : []));

  /** Code path → who has it. A line can have code of its own: then somebody reads it, and it belongs to no part. */
  const holders = new Map<string, string[]>();
  const hold = (codePath: string, id: string | null): void => {
    const at = cleaned(codePath);
    let ids = holders.get(at);
    if (!ids) holders.set(at, (ids = []));
    if (id !== null) ids.push(id);
  };
  for (const [id, el] of idx.elements) for (const p of storedCodePaths(el)) hold(p, id);
  for (const r of idx.relationships.values()) for (const p of storedCodePaths(r)) hold(p, null);

  const files = new Map<string, number>();
  const loose: string[] = [];
  /** Folders with a file that somebody has, which are not as a whole read by nobody. */
  const known = new Set<string>();
  for (const codePath of holders.keys()) for (const at of withParents(codePath)) known.add(at);
  /** Code path → the source files that it is the nearest of. */
  const under = new Map<string, number>();
  for (const f of sources) {
    const at = [...withParents(f)].find((p) => holders.has(p));
    if (at === undefined) loose.push(f);
    else under.set(at, (under.get(at) ?? 0) + 1);
  }
  // Once for each code path, not for each file: many parts can name the same one.
  for (const [at, n] of under) {
    const parts = new Set(holders.get(at)!.flatMap((id) => idx.ancestors(id)));
    for (const id of parts) files.set(id, (files.get(id) ?? 0) + n);
  }
  const places = new Map<string, number>();
  for (const f of loose) {
    // The widest folder in which nobody has anything; a file beside folders that somebody has is named itself.
    const place = [...withParents(f)].filter((p) => !known.has(p) && p !== ".").at(-1) ?? f;
    places.set(place, (places.get(place) ?? 0) + 1);
  }
  const unread: string[] = [];
  for (const [place] of [...places].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    if (unread.length === UNREAD_MAX) break;
    if (rules.gate.closedBy(place) === null) unread.push(place);
  }
  const unmapped = new Set(unmappedCode(env.project.root, idx).found.flatMap((f) => (f.target.type === "element" ? [f.target.id] : [])));
  return { files, unmapped, unread };
}

// ------------------------------------------------------------------ the plan

/** How many questions BMO may ask when a part is asked about for the first time: more for what is large and for what is tangled. */
export function capOf(p: Pick<TalkPart, "children" | "files" | "tangles">): number {
  const files = p.files ?? 0;
  const size = Number(p.children >= 6 || files >= 50) + Number(p.children >= 15 || files >= 200);
  return Math.min(BMO_TALK_LIMITS.questionsMost, BMO_TALK_LIMITS.questionsLeast + size + p.tangles.length);
}

/** How many it may ask in the next run of a round, `caps` being those of its runs so far; 0 when the round has had the most there can be. */
export function nextCap(p: Pick<TalkPart, "children" | "files" | "tangles">, caps: readonly number[]): number {
  if (!caps.length) return capOf(p);
  const left = BMO_TALK_LIMITS.questionsRound - caps.reduce((sum, c) => sum + c, 0);
  return Math.max(0, Math.min(BMO_TALK_LIMITS.questionsMore, left));
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Why a component has a round of its own; none: it is covered by the round of its container. */
const reasonsOf = (p: TalkPart): number => Number(p.tangles.includes("cycle")) + Number(p.lines >= TALK_COMPONENT.lines) + Number((p.files ?? 0) >= TALK_COMPONENT.files);

/** The parts the plan makes a round for, as many as there are of them, and the components that are over the number for one container. */
function chosen(parts: readonly TalkPart[]): { rounds: TalkPart[]; over: TalkPart[] } {
  const anyContainers = parts.some((p) => p.kind === "system" && p.children > 0);
  const [rounds, over]: [TalkPart[], TalkPart[]] = [[], []];
  const components = new Map<string, TalkPart[]>();
  for (const p of parts) {
    if (p.kind === "system") {
      if (p.children || !anyContainers) rounds.push(p);
    } else if (p.kind === "container") {
      if (p.children || p.code || p.tangles.includes("cycle")) rounds.push(p);
    } else if (reasonsOf(p)) {
      const of = components.get(p.parent!);
      if (of) of.push(p);
      else components.set(p.parent!, [p]);
    }
  }
  for (const list of components.values()) {
    const best = [...list].sort((a, b) => reasonsOf(b) - reasonsOf(a) || b.lines - a.lines || cmp(a.id, b.id));
    rounds.push(...best.slice(0, BMO_TALK_LIMITS.components));
    over.push(...best.slice(BMO_TALK_LIMITS.components));
  }
  return { rounds, over };
}

const named = ({ id, name, kind }: TalkPart): { id: string; name: string; kind: BmoTalkKind } => ({ id, name, kind });

/**
 * The rounds for these facts and what the person did. A part they added or asked about that the model does not have (or that they do
 * not see now) is left out: the store knows what was said about it.
 */
export function planTalk(facts: TalkFacts, by: TalkByPerson = { added: [] }): TalkPlan {
  const partOf = new Map(facts.parts.map((p) => [p.id, p]));
  const place = new Map(facts.parts.map((p, i) => [p.id, i]));
  const inOrder = (a: TalkPart, b: TalkPart): number => place.get(a.id)! - place.get(b.id)!;
  const all = chosen(facts.parts);
  const RANK: Record<BmoTalkKind, number> = { system: 0, container: 1, component: 2 };
  const byWeight = [...all.rounds].sort((a, b) => RANK[a.kind] - RANK[b.kind] || inOrder(a, b));
  const planned = new Set(byWeight.slice(0, BMO_TALK_LIMITS.rounds).map((p) => p.id));
  const extra = [...new Set([...by.added, ...(by.asked ?? [])])].flatMap((id) => (planned.has(id) ? [] : (partOf.get(id) ?? [])));
  const has = new Set([...planned, ...extra.map((p) => p.id)]);
  const last = extra.filter((p) => p.parent === undefined || !has.has(p.parent));
  const loose = new Set(last.map((p) => p.id));
  const order = facts.parts.filter((p) => has.has(p.id) && !underAny(partOf, p, loose));
  // What was added with a part that stands at the end stands after it.
  for (const p of last) order.push(...facts.parts.filter((x) => has.has(x.id) && nearestLoose(partOf, x, loose) === p.id));
  const added = new Set(by.added);
  const skipped = new Set(by.skipped ?? []);
  const rounds = order.map((p): PlannedRound => {
    const parent = p.parent === undefined ? undefined : partOf.get(p.parent);
    const who = !planned.has(p.id) && added.has(p.id) ? "person" : "plan";
    return {
      id: p.id,
      name: p.name,
      kind: p.kind,
      ...(parent ? { parent: { id: parent.id, name: parent.name } } : {}),
      why: talkWhy(p, who),
      by: who,
      counts: { children: p.children, lines: p.lines, files: p.files },
      tangles: [...p.tangles],
      cap: capOf(p),
      // The parts right inside it that have no round of their own, in the order of the model.
      deeper: facts.parts.filter((x) => x.parent === p.id && !has.has(x.id)).map(named),
      skipped: skipped.has(p.id),
    };
  });
  const listed = [...all.rounds, ...all.over]
    .filter((p) => !has.has(p.id))
    .sort(inOrder)
    .map(named);
  return { rounds, listed };
}

/** The nearest of `loose` that a part is or is in, by its ID; null: none. */
function nearestLoose(partOf: ReadonlyMap<string, TalkPart>, p: TalkPart, loose: ReadonlySet<string>): string | null {
  for (let at: TalkPart | undefined = p; at; at = at.parent === undefined ? undefined : partOf.get(at.parent)) if (loose.has(at.id)) return at.id;
  return null;
}
const underAny = (partOf: ReadonlyMap<string, TalkPart>, p: TalkPart, loose: ReadonlySet<string>): boolean => nearestLoose(partOf, p, loose) !== null;

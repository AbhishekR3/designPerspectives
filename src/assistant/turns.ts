/**
 * The splitter (Wave 33, COD-16): a request that needs more material than one prompt holds is planned as several, each made
 * of whole units, never of a cut item. `packed` is the loop that makes the parts, for every kind of request; this file has the
 * chat question too, and `importParts.ts` the units and sizes of an import (a level, a list of labels).
 *
 * - The units of a question (`Planned.units`, runTask.ts): its objects when it names two or more (`refs`); the one object it
 *   names and that object's children (`children`: the object itself is the first unit, with its own text, notes and the code
 *   no child maps); the boxes in scope of the diagram in view when it names none (`boxes`). A box outside the scope is no unit:
 *   it goes with every part that has a line to it.
 * - `splitHint` says whether a split would help, from the plan of the one turn: nothing is built for it.
 * - `planSplit` measures the units in one build with no size limit, puts neighbours together while they fit, evens the parts
 *   out, then builds every part as it will be sent (`planTask`). A part that is refused, or loses material of its units for
 *   its size while it has more than one, is halved and built again. What a single unit still loses is listed, as in one
 *   turn; a single unit that is refused is an error that names it. Same model, code and settings: same parts.
 * - When whole parts would be more than BMO_CONVERSATION_LIMITS.parts, the units are spread over that many at most: every unit
 *   is still placed, and the parts that leave material out for their size say so (`short`). Only units that do not fit even
 *   without their material are refused.
 * - There can be one part only: "ask" keeps each kind of material in a small share of the room, "ask-part" does not, so a
 *   question that loses an object in one turn may fit whole in one part. Then there is nothing to combine. An import that comes to
 *   one part is refused: its one request does the same.
 *
 * The parts' selectors are what a conversation stores (`parseStoredSelectors`): the earlier turns, a "send as it is" choice and
 * a picked local file are given anew with each preview, so they are not in them.
 */

import { BMO_CONVERSATION_LIMITS, type BmoSplitHint } from "../shared/types.js";
import { BmoError, estimateTokens } from "./backend.js";
import { tooLargeText } from "./contextWindow.js";
import type { ContextPack, LeftOut } from "./contextPack.js";
import { isDigestKey } from "./digestPack.js";
import type { BlockName, Template } from "./prompts.js";
import { importHintOf, measureImport } from "./importParts.js";
import { askFiles, PART_FILE_SHARE, partTemplate, planTask, refsLeft, splitHintOf, type AskUnits, type BmoEnv, type PartSelector, type Planned, type PlanOptions, type Selectors } from "./runTask.js";
import { partText, preview, sizeRefusal, type ImportLevelInput } from "./tasks.js";

/**
 * Units into groups of at most `capacity` tokens, in the order given, each group as full as its next unit allows. A unit is
 * never cut: one over the capacity is a group of its own.
 */
export function packUnits(units: readonly { id: string; tokens: number }[], capacity: number): string[][] {
  const tokens = new Map(units.map((u) => [u.id, u.tokens]));
  return groupWhile(
    units.map((u) => u.id),
    (ids) => ids.reduce((n, id) => n + tokens.get(id)!, 0) <= capacity,
  );
}

/** Neighbours put together while `fits` says so of the group; a unit that does not fit by itself stays alone. */
function groupWhile(ids: readonly string[], fits: (ids: string[]) => boolean): string[][] {
  const out: string[][] = [];
  for (const id of ids) {
    const last = out[out.length - 1];
    if (last && fits([...last, id])) last.push(id);
    else out.push([id]);
  }
  return out;
}

/** Whether this question, planned as one turn (`plan`), can be split and gains by it. Null for a part, a combine turn and every other task. */
export function splitHint(_env: BmoEnv, sel: Selectors, _opts: PlanOptions, plan: Planned): BmoSplitHint | null {
  return sel.task === "ask" && !sel.part && !sel.combine ? splitHintOf(plan) : null;
}

export interface SplitPlan {
  /** `short`: the part still leaves out material of its units for its size (its preview lists it; an import: main files), or has more to answer than one reply holds. */
  parts: { selectors: Selectors; covers: { id: string; name: string }[]; estTokens: number; short?: true }[];
  /** The question the parts were made from, without objects that are gone (what the turn that combines the answers is stored with). */
  question: Selectors;
  /** An import: every unit there is now, in order, those of the parts that keep their answer too. */
  units?: { id: string; name: string }[];
}

export interface SplitOptions {
  /**
   * The question was split before, and the parts that have an answer cover these units (their IDs). Every other unit the question
   * has now is planned, a new one too; there may be none left, and then no parts.
   */
  answered?: string[];
  /** An import: a part that has its answer carries what belongs to no unit (`PartSelector.rest`), so no other does. */
  restAnswered?: boolean;
  /** The number of the first part planned (default 1), when parts before it are kept. */
  first?: number;
  /** When to stop planning (ms since the epoch): a refusal in words instead of a server that hangs. */
  deadline?: number;
}

/** Tokens one line of the manifest takes besides its text ("- ", " — ", the line break). */
const LINE_TOKENS = 2;
/** The manifest lists at most this many left-out items (`MAX_MANIFEST_LINES` in contextPack.ts). */
const MANIFEST_LINES = 60;
/** How often the parts are evened out (each time the largest part's size is halved between two bounds). */
const EVEN_STEPS = 6;

/** What the parts hold of the units, block by block, from the build with no size limit. */
interface Measured {
  /** Tokens that go in with every part: the fixed text, the lens, the question, and docs, roles and earlier turns up to their share. */
  fixed: number;
  /** Of these, what no part can leave out: the fixed text, the lens and the question. */
  bare: number;
  /** What one part's optional blocks may use together before their shares are taken (`packBudget`). */
  room: number;
  /** What the code of one part may take: its share of the room, or the budget when that is less. */
  code: number;
  limit: number;
  items: Partial<Record<BlockName, { of: readonly string[]; tokens: number }[]>>;
  /** The lines of the manifest that name what is left out of a unit whatever the size (fields, closed files). */
  lines: { of: readonly string[]; tokens: number }[];
  /** What each block may take of the room. */
  shares: Template["shares"];
}

/** The blocks whose material belongs to units, besides the text that always goes in. */
const UNIT_BLOCKS: readonly BlockName[] = ["decisions", "notes", "stickies", "comments", "attached-files", "facts", "code"];

function measure(pack: ContextPack, u: AskUnits, one: Planned): Measured {
  const template = partTemplate(!!one.digests);
  const { shares } = template;
  const limit = one.context.maxInputTokens ?? Infinity;
  const room = u.room ?? Infinity;
  const units = (of: readonly string[] | undefined) => [...new Set((of ?? []).flatMap((id) => u.owners(id)))];
  const items: Measured["items"] = {};
  let fixed = estimateTokens(template.system(one.context.variant ?? "direct"));
  let bare = fixed;
  const shared = new Map<BlockName, number>();
  for (const x of pack.items) {
    if (x.block === "objects" || x.block === "context" || x.block === "part") continue;
    const of = UNIT_BLOCKS.includes(x.block) ? units(x.of) : [];
    if (of.length) (items[x.block] ??= []).push({ of, tokens: x.tokens });
    else shared.set(x.block, (shared.get(x.block) ?? 0) + x.tokens);
  }
  for (const [block, tokens] of shared) {
    fixed += Math.min(tokens, Math.floor((shares[block] ?? 1) * room));
    if (shares[block] === undefined) bare += tokens;
  }
  // Each part has the digests of its own units and of what is beside them, which are not in this build: the block is taken as full.
  if (room !== Infinity) fixed += Math.floor((shares.digests ?? 0) * room);
  const line = (l: LeftOut) => estimateTokens(l.what + l.reason) + LINE_TOKENS;
  const lines: Measured["lines"] = [];
  for (const l of pack.manifest.leftOut) {
    const of = units(l.of);
    if (of.length) lines.push({ of, tokens: line(l) });
    else fixed += line(l);
  }
  // The manifest's own lines about the blocks, the fences and the lead line.
  return { fixed: fixed + 250, bare: bare + 250, room, code: Math.min(Math.floor(shares.code! * room), u.codeCap), limit, items, lines, shares };
}

/** What a code file takes at most in a part with this much room for code: it is cut there, and its line numbers and title come on top. */
const cutFile = (code: number): number => Math.ceil(code * PART_FILE_SHARE * 1.2);

/** What a group of units takes in one part. */
export interface Size {
  tokens: number;
  /** It fits with all its material. */
  fits: boolean;
  /** It fits when all that can be left out is. */
  placed: boolean;
  /** All its material, whatever the shares and the limit: what `spread` evens out. */
  whole: number;
}

function sizeOf(ids: readonly string[], u: AskUnits, m: Measured): Size {
  const group = new Set(ids);
  const mine = <T extends { of: readonly string[] }>(l: readonly T[] | undefined): T[] => (l ?? []).filter((x) => x.of.some((id) => group.has(id)));
  const head = partText({ index: 1, of: 1, covers: u.units.filter((x) => group.has(x.id)), others: u.units.filter((x) => !group.has(x.id)) });
  const core = u.coreTokens(ids) + estimateTokens(head);
  let tokens = m.fixed + core;
  let whole = tokens;
  let lines = 0;
  for (const l of mine(m.lines).slice(0, MANIFEST_LINES)) lines += l.tokens;
  tokens += lines;
  let fits = true;
  for (const block of UNIT_BLOCKS) {
    const cap = block === "code" ? m.code : Math.floor((m.shares[block] ?? 1) * m.room);
    // An item over the block's whole share goes into no part, so it does not make a part smaller.
    const list = mine(m.items[block])
      .map((x) => (block === "code" ? Math.min(x.tokens, cutFile(m.code)) : x.tokens))
      .filter((t) => t <= cap);
    const sum = list.reduce((n, t) => n + t, 0);
    if (sum > cap || (block === "code" && list.length > askFiles(ids.length))) fits = false;
    tokens += Math.min(sum, cap);
    whole += sum;
  }
  return { tokens, fits: fits && tokens <= m.limit, placed: m.bare + core <= m.limit, whole };
}

/**
 * The groups of the units, as few as fit. Taken in order, each as full as it goes, the last part could be one small unit: a turn
 * spent on nearly nothing. So the largest part's size is lowered as far as the number of parts allows.
 */
function groups(ids: readonly string[], size: (ids: readonly string[]) => Size): string[][] {
  const best = groupWhile(ids, (g) => size(g).fits);
  return even(
    ids,
    best,
    best.length,
    (g) => (size(g).fits ? size(g).tokens : Infinity),
    (g) => size(g).tokens,
  );
}

/**
 * The groups when whole ones would be more than `most`: every unit is placed, and their material is spread as evenly as it goes, so
 * as little as possible is left out of any part. Null when even without their material the units need more groups than that.
 */
function spread(ids: readonly string[], size: (ids: readonly string[]) => Size, most: number): string[][] | null {
  const best = groupWhile(ids, (g) => size(g).placed);
  if (best.length > most) return null;
  return even(
    ids,
    best,
    most,
    (g) => (size(g).placed ? size(g).whole : Infinity),
    (g) => size(g).whole,
  );
}

/** Lowers the largest group's size as far as at most `most` groups allow. `cost`: Infinity for a group that may not be made. */
function even(ids: readonly string[], start: string[][], most: number, cost: (g: readonly string[]) => number, tokens: (g: readonly string[]) => number): string[][] {
  let best = start;
  let high = Math.max(...best.map(tokens));
  let low = Math.max(...ids.map((id) => tokens([id])));
  for (let n = 0; n < EVEN_STEPS && low < high; n++) {
    const mid = Math.floor((low + high) / 2);
    const g = groupWhile(ids, (x) => cost(x) <= mid);
    if (g.length <= most) [best, high] = [g, mid];
    else low = mid + 1;
  }
  return best;
}

/** A run of units in two, where the larger half is smallest. */
function halves(ids: readonly string[], tokens: (ids: readonly string[]) => number): string[][] {
  let at = 1;
  let least = Infinity;
  for (let n = 1; n < ids.length; n++) {
    const max = Math.max(tokens(ids.slice(0, n)), tokens(ids.slice(n)));
    if (max < least) [at, least] = [n, max];
  }
  return [ids.slice(0, at), ids.slice(at)];
}

const TOO_MANY = (n: number, by: PartSelector["by"]): string =>
  `This question would need more than ${BMO_CONVERSATION_LIMITS.parts} turns (${n} were planned). ${by === "refs" ? "Name fewer objects" : "Name the objects you mean in the question"}, pick a lens that shows less, or use a model with a larger context window.`;

/** A request as `packed` splits it. */
interface Splitting {
  /** The units to place, in order. */
  ids: readonly string[];
  /** The first grouping, where it is not worked out from the sizes: one part that has no unit. */
  groups?: readonly (readonly string[])[];
  size(ids: readonly string[]): Size;
  /**
   * One part as it would be sent. `est`: its prompt, undefined when it cannot be built. `loses`: it leaves out material that a
   * smaller part has room for. `short`: what the part is marked with when it is kept as it is (default: `loses`).
   */
  build(ids: readonly string[]): { est: number | undefined; tooLarge: BmoError | null; loses: boolean; short?: boolean };
  /** The number of the first part. */
  first: number;
  nameOf(id: string): string;
  tooMany(planned: number): string;
  /** Why it stops when a part of one unit cannot be built. */
  failed: string;
}

/**
 * The parts of a request: as few as fit, evened out, each built as it will be sent, and halved when it is refused or loses
 * material of its units. It yields after the grouping and after each prompt it built.
 */
function* packed(s: Splitting): Generator<undefined, { ids: readonly string[]; estTokens: number; short: boolean }[], undefined> {
  const { ids, first } = s;
  const memo = new Map<string, Size>();
  // A group is a run of the units, so its two ends name it.
  const size = (g: readonly string[]): Size => {
    const key = `${g[0]}\u0000${g[g.length - 1]}`;
    let known = memo.get(key);
    if (!known) memo.set(key, (known = s.size(g)));
    return known;
  };
  const most = BMO_CONVERSATION_LIMITS.parts;
  let parts: { ids: readonly string[]; estTokens: number; short: boolean }[] = [];
  let queue: (readonly string[])[] = s.groups ? [...s.groups] : groups(ids, size);
  yield;
  /** The parts are as many as they may be, so what does not fit is left out of them and listed. */
  let full = false;
  while (queue.length) {
    const planned = parts.length + queue.length;
    if (first - 1 + planned > most) {
      const wide: string[][] | null = full ? null : spread(ids, size, most - (first - 1));
      if (!wide) throw new BmoError("too-large", s.tooMany(planned));
      [full, parts, queue] = [true, [], wide];
      yield;
    }
    const g = queue.shift()!;
    const { est, tooLarge, loses, short = loses } = s.build(g);
    yield;
    if (g.length > 1 && (est === undefined || tooLarge || (loses && !full))) {
      queue.unshift(...halves(g, (x) => size(x).tokens));
      continue;
    }
    if (est === undefined) throw new BmoError("refused", s.failed);
    if (tooLarge?.tooLarge && tooLarge.tooLarge.limit !== null) {
      const x = tooLarge.tooLarge;
      throw new BmoError("too-large", `"${s.nameOf(g[0]!)}" does not fit in a turn of its own. ${tooLargeText({ ...x, limit: x.limit! })}`, { tooLarge: x });
    }
    parts.push({ ids: g, estTokens: est, short });
  }
  return parts;
}

const ONE_LEFT = "Only one object of this question is left to ask about, so there is nothing to split. Ask the question again.";

/** The selectors a part is made from: what a conversation keeps of the question's. */
function kept(sel: Selectors): Selectors {
  const out: Selectors = { task: sel.task };
  for (const k of ["level", "container", "text", "refs", "diagram", "lens", "docs", "threads", "include"] as const) if (sel[k] !== undefined) Object.assign(out, { [k]: sel[k] });
  return out;
}

/**
 * The parts of a question that needs more than one turn. Throws `BmoError`: "refused" when it cannot be split, when one turn
 * holds all of it, or at the deadline; "too-large" when one unit alone does not fit, or the units need more than
 * BMO_CONVERSATION_LIMITS.parts parts even without their material; and what `planTask` throws for the question itself.
 */
export function planSplit(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions = {}): SplitPlan {
  const steps = planSteps(env, sel, opts, o);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/** `planSplit` for a server: `between` is awaited after every step of it, so others are answered while a large model is planned. It may throw to stop. */
export async function planSplitInSteps(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions, between: () => Promise<void>): Promise<SplitPlan> {
  const steps = planSteps(env, sel, opts, o);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
    await between();
  }
}

/** The parts of a question; without the digests of the code when it cannot be split with them: they take a little more room. */
function* askSteps(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions): Generator<undefined, SplitPlan, undefined> {
  try {
    return yield* askStepsWith(env, sel, opts, o);
  } catch (e) {
    if (!opts.digests || !(e instanceof BmoError)) throw e;
    // Nor is one asked for by its key then: it would be refused as something the question does not read. A conversation keeps no empty list.
    const { include, ...rest } = sel;
    const others = include?.filter((k) => !isDigestKey(k)) ?? [];
    return yield* askStepsWith(env, others.length ? { ...rest, include: others } : rest, { ...opts, digests: null }, o);
  }
}

/** The planning itself; it yields after each prompt it built and each grouping of the units. */
function planSteps(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions): Generator<undefined, SplitPlan, undefined> {
  if (!sel.part && !sel.combine) {
    if (sel.task === "ask") return askSteps(env, sel, opts, o);
    if (sel.task === "import-level" || sel.task === "suggest-labels") return importSteps(env, sel, opts, o);
  }
  throw new BmoError("refused", "Only a question can be split into turns, and an import or a list of labels into parts; a part of one cannot be split again.");
}

function* askStepsWith(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions): Generator<undefined, SplitPlan, undefined> {
  const inTime = () => {
    if (o.deadline !== undefined && Date.now() > o.deadline)
      throw new BmoError("refused", "Planning the turns took too long. Name fewer objects in the question, or ask about a smaller part of the model.");
  };
  const question = kept(sel);
  const covered = o.answered ? new Set(o.answered) : null;
  if (covered && question.refs) {
    const named = question.refs.length;
    question.refs = refsLeft(env, question.refs);
    const open = question.refs.filter((id) => !covered.has(id));
    if (!question.refs.length || (named > 1 && !open.length)) return { parts: [], question };
    if (named > 1 && question.refs.length === 1) throw new BmoError("refused", ONE_LEFT);
  }
  // The earlier turns take room in every part: they are measured and built with, and given again with each preview.
  const history = sel.history ? { history: sel.history } : {};
  const first = o.first ?? 1;
  // What a search found for a question that names no object goes with its first part, as it will when that part is previewed.
  const { found, ...bare } = opts;
  const withPieces = (g: readonly string[]): PlanOptions => (found && first === 1 && g[0] === ids[0] ? opts : bare);
  inTime();
  const one = planTask(env, { ...question, ...history }, opts);
  yield;
  const u = one.units;
  if (!u && covered) {
    // The one object has no children any more: its own part has its answer, or it is all there is to ask about.
    if (question.refs?.every((id) => covered.has(id))) return { parts: [], question };
    throw new BmoError("refused", ONE_LEFT);
  }
  if (!u) throw new BmoError("refused", "This question cannot be split into turns: it names no two objects, no object with parts of its own, and no diagram with several boxes is in view.");
  if (!covered && !splitHintOf(one)) throw new BmoError("refused", "This question fits in one turn with all of its material, so there is nothing to split.");
  const ids = u.units.map((x) => x.id).filter((id) => !covered?.has(id));
  if (!ids.length) return { parts: [], question };

  const alone = u.units.find((x) => x.alone)?.id;
  const partOf = (group: readonly string[], index: number, of: number): PartSelector => {
    const g = new Set(group);
    return {
      by: u.by,
      ids: group.filter((id) => id !== alone),
      ...(alone !== undefined && g.has(alone) ? { rest: true as const } : {}),
      others: u.units.map((x) => x.id).filter((id) => !g.has(id)),
      index,
      of,
    };
  };
  const plan = (group: readonly string[], index: number, of: number, options: PlanOptions): Planned => {
    inTime();
    return planTask(env, { ...question, ...history, part: partOf(group, index, of) }, options);
  };

  // One build of every unit with nothing left out for size: what each unit takes, block by block.
  const all = plan(ids, 1, 1, { ...(opts.variant ? { variant: opts.variant } : {}), measure: true });
  yield;
  if (!all.pack) throw new BmoError("refused", "The question could not be measured for a split.");
  const m = measure(all.pack, u, one);
  const nameOf = new Map(u.units.map((x) => [x.id, x.name]));
  const most = BMO_CONVERSATION_LIMITS.parts;
  const parts = yield* packed({
    ids,
    size: (g) => {
      inTime();
      return sizeOf(g, u, m);
    },
    build: (g) => {
      // Built with the widest numbers a part can have, so the real ones never make it larger.
      // The first part is built as the first one: it has the map of the code.
      const p = plan(g, first === 1 && g[0] === ids[0] ? 1 : most, most, withPieces(g));
      const est = p.estTokens;
      return { est, tooLarge: est === undefined ? null : sizeRefusal(p.task, est, p.context), loses: loses(p, u, m.room) };
    },
    first,
    nameOf: (id) => nameOf.get(id)!,
    tooMany: (n) => TOO_MANY(n, u.by),
    failed: "A part of the question could not be built.",
  });
  const of = first - 1 + parts.length;
  return {
    question,
    parts: parts.map((p, n) => ({
      selectors: { ...question, part: partOf(p.ids, first + n, of) },
      covers: p.ids.map((id) => ({ id, name: nameOf.get(id)! })),
      estTokens: p.estTokens,
      ...(p.short ? { short: true as const } : {}),
    })),
  };
}

/** Whether a part leaves out material of its units for its size that a smaller part has room for. (A file cut at its usual length is not a loss.) */
const loses = (p: Planned, u: AskUnits, room: number): boolean =>
  !!p.pack?.manifest.leftOut.some(
    (l) =>
      l.by && (l.block === "code" || (l.of ?? []).some((id) => u.owners(id).length)) && (l.tokens === undefined || l.tokens <= Math.floor(((p.template as Template).shares[l.block!] ?? 1) * room)),
  );

// ------------------------------------------------------------------ an import

/** The words for a level and for a list of labels. */
const IMPORT_WORDS = {
  candidates: {
    fits: "This level fits in one request, so there is nothing to split.",
    many: "Leave more folders out in the intake, choose a smaller container (C3), or use a model with a larger context window.",
    slow: "Leave more folders out in the intake, or choose a smaller container (C3).",
  },
  relationships: {
    fits: "These relationships fit in one request, so there is nothing to split.",
    many: "Give some of the relationships a label yourself first, or use a model with a larger context window.",
    slow: "Give some of the relationships a label yourself first.",
  },
} as const;

/** Whether a part of a level has anything of the code to show. */
function hasMaterial(p: Planned): boolean {
  const { facts, edges, attachments } = (p.inputs as ImportLevelInput).digest;
  return facts.shown + facts.leftOut + edges.shown + attachments.length > 0;
}

/** The parts of a level or of a list of labels. Their answers are put together by dp, so there is no turn that combines them, and no part alone. */
function* importSteps(env: BmoEnv, sel: Selectors, opts: PlanOptions, o: SplitOptions): Generator<undefined, SplitPlan, undefined> {
  const question = kept(sel);
  const one = planTask(env, question, opts);
  yield;
  const u = one.importUnits;
  // Read once, so every part is told the same and is measured with it.
  const partOpts: PlanOptions = { ...opts, ...(u ? { importUnits: u } : {}), ...(one.interview ? { interview: one.interview } : {}) };
  if (!u) throw new BmoError("refused", "C1 is asked in one request: only C2, C3 and the relationship labels are split into parts.");
  const words = IMPORT_WORDS[u.level ? "candidates" : "relationships"];
  const inTime = () => {
    if (o.deadline !== undefined && Date.now() > o.deadline) throw new BmoError("refused", `Planning the parts took too long. ${words.slow}`);
  };
  const covered = o.answered ? new Set(o.answered) : null;
  const all = u.units.map((x) => x.id);
  const units = u.units.map(({ id, name }) => ({ id, name }));
  const ids = all.filter((id) => !covered?.has(id));
  // Every candidate has its answer or has left. What belongs to none (a README) is still to be asked about when no answered part had it.
  const restOnly =
    !!covered && !ids.length && !!u.level && !o.restAnswered && hasMaterial(planTask(env, { ...question, part: { by: u.by, ids: [], rest: true, others: all, index: 1, of: 1 } }, partOpts));
  if (covered && !ids.length && !restOnly) return { parts: [], question, units };
  const { estTokens } = preview(one.task, one.inputs, one.context);
  yield;
  if (!covered && !importHintOf(one, estTokens)) throw sizeRefusal(one.task, estTokens, one.context) ?? new BmoError("refused", words.fits);

  const m = measureImport(one, estTokens, u);
  const carriesRest = (g: readonly string[]): boolean => !!u.level && !o.restAnswered && g[0] === ids[0];
  const partOf = (g: readonly string[], index: number, of: number): PartSelector => {
    const own = new Set(g);
    return { by: u.by, ids: [...g], ...(carriesRest(g) ? { rest: true as const } : {}), others: all.filter((id) => !own.has(id)), index, of };
  };
  const nameOf = new Map(u.units.map((x) => [x.id, x.name]));
  const most = BMO_CONVERSATION_LIMITS.parts;
  const first = o.first ?? 1;
  const parts = yield* packed({
    ids,
    ...(restOnly ? { groups: [[]] } : {}),
    size: (g) => {
      inTime();
      return m.size(g, carriesRest(g));
    },
    build: (g) => {
      inTime();
      const p = planTask(env, { ...question, part: partOf(g, most, most) }, partOpts);
      const est = preview(p.task, p.inputs, p.context).estTokens;
      return { est, tooLarge: sizeRefusal(p.task, est, p.context), loses: m.loses(p, g, carriesRest(g)), short: m.short(p, g, carriesRest(g)) };
    },
    first,
    nameOf: (id) => nameOf.get(id) ?? "What belongs to no candidate",
    tooMany: (n) => `This would need more than ${most} parts (${n} were planned). ${words.many}`,
    failed: "A part could not be built.",
  });
  if (!covered && parts.length < 2) throw new BmoError("refused", words.fits);
  const of = first - 1 + parts.length;
  return {
    question,
    units,
    parts: parts.map((p, n) => ({
      selectors: { ...question, part: partOf(p.ids, first + n, of) },
      covers: p.ids.map((id) => ({ id, name: nameOf.get(id)! })),
      estTokens: p.estTokens,
      ...(p.short ? { short: true as const } : {}),
    })),
  };
}

/** The rules about how containers work together at run time (Wave 8): many lines, long chains of calls, events in a loop, topics nobody reads. */

import { inGroup, lineName, resting, withIndex, type Check, type FindingKey, type Found, type NotRun, type ProducerResult } from "../findings.js";
import { listFlows } from "../flows.js";
import { coupling } from "../metrics.js";
import { CONNECTOR_KINDS, KIND_KEY, splitTech, type Index } from "../modelEdits.js";
import { str } from "../util.js";
import type { Relationship, Workspace } from "../workspace.js";
import { accessColumnKey, type AccessEntry } from "../../shared/dataAccess.js";
import { kindOfLine, type LineKind } from "../../shared/lineKinds.js";
import type { RuleId } from "../../shared/rules.js";
import type { Flow } from "../../shared/types.js";
import {
  boxOf,
  containerOf,
  dataInOrder,
  firstNames,
  groupBy,
  isInside,
  isLinked,
  isWholeSystem,
  labelOf,
  Letters,
  limitOf,
  listed,
  modelOrder,
  nameIn,
  namesOf,
  namesQueue,
  oneLine,
  plural,
  remembered,
  restingAround,
  symbolOf,
  technologyText,
  wayRound,
  withSymbol,
  type AccessFacts,
  type RuleContext,
} from "./context.js";

/** The element, when it is a software system whose containers are in the model. */
const wholeSystem = (idx: Index, id: string): string | null => (isWholeSystem(idx, id) ? id : null);

// ------------------------------------------------------------------ many lines between two containers

const pairLine = oneLine((n) => `${plural(n, "pair of boxes has", "pairs of boxes have")} many lines between them`);

/** Two containers with `from` or more lines between them, in both directions together, those of their components included. */
function chattyPairs(idx: Index, from: number): ProducerResult {
  const rule = "runtime/chatty-pair";
  const pairs = new Map<string, { a: string; b: string; lines: Relationship[] }>();
  const keyOf = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a]);
  /** The lines that stop at a whole system with containers, by their two ends: each may belong to any pair with a container of it. */
  const whole = new Map<string, string[]>();
  for (const r of idx.relationships.values()) {
    const a = boxOf(idx, r.sourceId);
    const b = boxOf(idx, r.destinationId);
    if (a === null || b === null) {
      const [from, to] = [a ?? wholeSystem(idx, r.sourceId), b ?? wholeSystem(idx, r.destinationId)];
      if (from === null || to === null || idx.top(from) === idx.top(to)) continue;
      const lines = whole.get(keyOf(from, to)) ?? [];
      whole.set(keyOf(from, to), lines);
      lines.push(r.id);
      continue;
    }
    if (a === b) continue;
    const key = keyOf(a, b);
    const pair = pairs.get(key) ?? { a, b, lines: [] };
    pairs.set(key, pair);
    pair.lines.push(r);
  }
  // A pair stands where its first line does, so the pairs are in the order of the model.
  const found = [...pairs.values()].flatMap(({ a, b, lines }): Found[] => {
    const [first] = lines;
    if (!first || lines.length < from) return [];
    const there = lines.filter((r) => boxOf(idx, r.sourceId) === a).length;
    const back = lines.length - there;
    const [one, other] = [nameIn(idx, a), nameIn(idx, b)];
    const canJoin = idx.kindOf(a) === "container" && idx.kindOf(b) === "container";
    return [
      {
        rule,
        target: { type: "relationship", id: first.id },
        facts: [],
        title: `${lines.length} lines go between "${one}" and "${other}"`,
        detail: `${there} from "${one}" to "${other}" and ${back} the other way, those of their components included. Each is a call that can be slow or fail. See whether one larger call can take the place of several${canJoin ? ", or whether the two are better one container" : ""}.`,
        evidence: [
          { element: a, fact: `${plural(there, "line")} to the other` },
          { element: b, fact: `${plural(back, "line")} to the other` },
          ...listed(
            lines.map((r) => ({ element: r.sourceId, fact: `a line ${labelOf(r)}` })),
            18,
          ),
        ],
        involved: lines.map((r) => r.id),
        line: inGroup(pairLine, `${one} and ${other}`),
      },
    ];
  });

  /** The pairs that would have enough lines if those at a whole system were theirs too; a system stands for itself where no container has a line. */
  const unsure = new Set<string>();
  /** What is said of them rests on these: the boxes, and the lines that were counted. */
  const behind: string[] = [];
  const isUnsure = (a: string, b: string, lines: readonly string[]): void => {
    unsure.add(`${nameIn(idx, a)} and ${nameIn(idx, b)}`);
    for (const id of [a, b, ...lines]) behind.push(id);
  };
  if (whole.size) {
    const at = (a: string, b: string): readonly string[] => whole.get(keyOf(a, b)) ?? [];
    for (const { a, b, lines } of pairs.values()) {
      if (lines.length >= from) continue;
      const [sa, sb] = [idx.top(a), idx.top(b)];
      const more = [...(sb === b ? [] : at(a, sb)), ...(sa === a ? [] : at(sa, b)), ...(sa === a || sb === b ? [] : at(sa, sb))];
      if (more.length && lines.length + more.length >= from) isUnsure(a, b, [...lines.map((r) => r.id), ...more]);
    }
    for (const [key, own] of whole) {
      const [a = "", b = ""] = JSON.parse(key) as string[];
      const [sa, sb] = [idx.top(a), idx.top(b)];
      // What stops at the systems of both may be theirs as well.
      const all = [...own, ...(sa === a ? [] : at(sa, b)), ...(sb === b ? [] : at(a, sb))];
      if (all.length >= from) isUnsure(a, b, all);
    }
  }
  const reason = `Lines stop at a whole software system, and the model does not say at which of its containers, so dp cannot tell whether ${from} or more go between two containers there: ${firstNames([...unsure])}. Draw the lines at the container.`;
  return { rules: [rule], found, notRun: unsure.size ? [{ rules: [rule], reason, restsOn: resting(behind) }] : [] };
}

// ------------------------------------------------------------------ long chains of waiting calls

/** The kinds whose caller waits for the answer. */
const WAITS: ReadonlySet<LineKind | ""> = new Set<LineKind>(["sync-api", "db-connection", "cloud-service"]);
const KIND_LABEL = new Map(CONNECTOR_KINDS);

/** What a chain needs to know of a line: the boxes at its ends (null: a person or a whole system), and its kind with where it is from. */
interface FlowLine {
  id: string;
  from: string | null;
  to: string | null;
  kind: LineKind | "";
  says: string;
}

/** One step that is going on: who was asked, and, when the asker waits, how many calls wait for it with this one. */
interface OpenCall {
  line: FlowLine;
  step: number;
  /** The waiting calls up to this one; 0 when nobody waits for it. */
  depth: number;
  /** The call that waits for this one's asker. */
  before: OpenCall | null;
}

/** The steps that are going on, the last one on top, each found by what it is about without looking at the others. */
class OpenCalls {
  private readonly stack: OpenCall[] = [];
  private readonly places = new Map<string, number[]>();
  private static keys({ line: { id, from, to } }: OpenCall): string[] {
    return [`line ${id}`, `to ${to}`, `from ${from}`, `pair ${JSON.stringify([from, to])}`];
  }

  push(call: OpenCall): void {
    for (const key of OpenCalls.keys(call)) {
      const at = this.places.get(key);
      if (at) at.push(this.stack.length);
      else this.places.set(key, [this.stack.length]);
    }
    this.stack.push(call);
  }
  /** Close the call at `place` and everything on top of it. */
  close(place: number): void {
    while (this.stack.length > place) {
      const call = this.stack.pop();
      if (call) for (const key of OpenCalls.keys(call)) this.places.get(key)?.pop();
    }
  }
  /** Where the last open call over this line is; else the last one between the same two boxes. */
  answeredBy(line: FlowLine): number | undefined {
    const { id, from, to } = line;
    // Two people are not the same just because neither has a box.
    const same = from === null || to === null ? undefined : this.places.get(`pair ${JSON.stringify([from, to])}`);
    return this.places.get(`line ${id}`)?.at(-1) ?? same?.at(-1);
  }
  /** The last open call that `box` was asked with, and its place. */
  asked(box: string): { call: OpenCall; place: number } | null {
    const place = this.places.get(`to ${box}`)?.at(-1);
    const call = place === undefined ? undefined : this.stack[place];
    return place === undefined || !call ? null : { call, place };
  }
  /** Where the first open call that `box` made is. */
  firstOf(box: string): number | undefined {
    return this.places.get(`from ${box}`)?.[0];
  }
}

/**
 * The longest run of calls in a flow that wait for each other, first call first. The steps are taken one after the other, as they are
 * listed; dp numbers them 1, 2, 3, so steps that run at the same time (the same number twice, in a file from elsewhere) are too.
 *
 * - A step that is a reply closes the call it answers, and what that one had open.
 * - So does a step back to the one who waits for the box that makes it: that is the answer, drawn as a line of its own.
 * - Whoever makes a step is not waiting any more: what it had asked before is answered, drawn or not. Its call goes on top of the one
 *   it was asked with itself.
 * - A step within one container changes nothing: the container goes on.
 * - A step nobody waits for (`waits` says no) starts the count anew at who receives it; so does one of a person or a whole system.
 */
function longestChain(steps: readonly { line: FlowLine; reply: boolean; step: number }[], waits: (line: FlowLine) => boolean): OpenCall[] {
  const open = new OpenCalls();
  let longest: OpenCall | null = null;
  for (const { line, reply, step } of steps) {
    const { from, to } = line;
    if (from !== null && from === to) continue;
    if (reply) {
      const at = open.answeredBy(line);
      if (at !== undefined) open.close(at);
      continue;
    }
    const asked = from === null ? null : open.asked(from);
    if (asked?.call.depth && asked.call.line.from === to) {
      open.close(asked.place);
      continue;
    }
    if (from !== null) {
      const done = asked ? asked.place + 1 : open.firstOf(from);
      if (done !== undefined) open.close(done);
    }
    if (to === null) continue;
    const before = asked?.call.depth ? asked.call : null;
    const call: OpenCall = from !== null && waits(line) ? { line, step, depth: (before?.depth ?? 0) + 1, before } : { line, step, depth: 0, before: null };
    open.push(call);
    if (call.depth > (longest?.depth ?? 0)) longest = call;
  }
  const chain: OpenCall[] = [];
  for (let c = longest; c; c = c.before) chain.push(c);
  return chain.reverse();
}

/** Boxes of a chain that the text names before it counts the rest. */
const CHAIN_NAMES = 6;

function longChains(ws: Workspace, idx: Index, from: number): ProducerResult {
  const rule = "runtime/long-chain";
  const lines = new Map<string, FlowLine>();
  const lineOf = (id: string): FlowLine | null => {
    const known = lines.get(id);
    if (known) return known;
    const r = idx.relationships.get(id);
    if (!r || !idx.elements.has(r.sourceId) || !idx.elements.has(r.destinationId)) return null;
    const set = str(r.properties?.[KIND_KEY]);
    const technologies = splitTech(r.technology);
    const kind = kindOfLine(set, technologies);
    const says = kind === set ? `the kind of its line is "${KIND_LABEL.get(kind) ?? kind}"` : `the technology of its line is ${technologyText(technologies)}`;
    const line: FlowLine = { id, from: boxOf(idx, r.sourceId), to: boxOf(idx, r.destinationId), kind, says };
    lines.set(id, line);
    return line;
  };

  const found: Found[] = [];
  const unsure: Flow[] = [];
  const flows: Flow[] = ws.views.dynamicViews.length ? listFlows(ws) : [];
  for (const flow of flows) {
    const steps = flow.steps.flatMap(({ relationshipId, response }, i) => {
      const line = lineOf(relationshipId);
      return line ? [{ line, reply: response, step: i + 1 }] : [];
    });
    const chain = longestChain(steps, ({ kind }) => WAITS.has(kind));
    if (chain.length < from) {
      if (steps.some((s) => !s.line.kind) && longestChain(steps, ({ kind }) => !kind || WAITS.has(kind)).length >= from) unsure.push(flow);
      continue;
    }
    const boxes = [chain[0]?.line.from, ...chain.map((c) => c.line.to)].flatMap((id) => (id ? [id] : []));
    const names = boxes.map((id) => nameIn(idx, id));
    const way = `${names.slice(0, CHAIN_NAMES).join(" → ")}${names.length > CHAIN_NAMES ? ` and ${names.length - CHAIN_NAMES} more` : ""}`;
    found.push({
      rule,
      target: { type: "diagram", id: flow.key },
      facts: [],
      title: `Flow "${flow.title}" has ${chain.length} calls in a row that wait for each other`,
      detail: `${way}. The first one is as slow as all of them together, and down when any of them is. Answer first and do the rest later, or send an event. Counted between containers; a call waits by the kind of its line, or by its technology when no kind is set.`,
      evidence: listed(
        boxes.map((element, i) => ({ element, fact: i ? `asked in step ${chain[i - 1]?.step}, and the one before it waits for the answer: ${chain[i - 1]?.line.says}` : "starts the chain" })),
      ),
      involved: boxes,
      line: `Flow "${flow.title}" has ${chain.length} calls in a row that wait for each other (${way}): answer first and do the rest later, or send an event.`,
    });
  }
  const reason = `${plural(unsure.length, "flow goes", "flows go")} over lines with no kind and no technology that says one, and would have ${from} or more calls in a row if those wait for an answer: ${firstNames(unsure.map((f) => `"${f.title}"`))}. Set the kind of those lines.`;
  return { rules: [rule], found, notRun: unsure.length ? [{ rules: [rule], reason, restsOn: (hides) => unsure.some((f) => hides.diagram(f.key)) }] : [] };
}

// ------------------------------------------------------------------ topics

/** A topic: data that a queue holds, or data of the kind "topic" wherever it is. */
interface Topic {
  key: string;
  holderId: string;
  name: string;
  /** Whether the element lists it; one that only lines name is not told from another of its name in the same container. */
  isListed: boolean;
  /** What each line says about it, with the element whose letters they are. */
  uses: TopicUse[];
}

interface TopicUse {
  /** The relationship. */
  line: string;
  by: string;
  ops: string;
  legacy: boolean;
}

/** A topic by its name within a container, whichever part of it holds the topic. */
const inContainer = (idx: Index, { holderId, name }: Pick<Topic, "holderId" | "name">): string => accessColumnKey(containerOf(idx, holderId) ?? holderId, name);

const isQueue = (idx: Index, id: string): boolean => withSymbol(idx, id, "queue") !== null;

/**
 * The topics in the model's order, each holder's as it lists them. Of data that neither end of a line lists the Data access page takes
 * the end the line points to for the holder; between a queue and something else it is the queue, whichever way the line points. A line
 * to a part of a queue may name a topic that the queue lists, or the other way round: that is the one topic, not a second one. So are
 * those that only lines name, at the queue and at its parts.
 */
function topicsOf(idx: Index, facts: AccessFacts): Topic[] {
  const topics = new Map<string, Topic>();
  const groupOf = new Map(facts.columns.map((c) => [c.key, c.group]));
  const topic = (holderId: string, name: string): Topic => {
    const key = accessColumnKey(holderId, name);
    const t = topics.get(key) ?? { key, holderId, name, isListed: groupOf.get(key) === "listed", uses: [] };
    topics.set(key, t);
    return t;
  };
  for (const c of dataInOrder(idx, facts)) if (c.kind === "topic" || isQueue(idx, c.holderId)) topic(c.holderId, c.asset);
  /**
   * The topic a line is about, by its key, and what the line says of it. Data that the other end of a queue holds is a topic of the queue
   * when neither end lists it. A copy from the hub's catalog may list it there, which is not seen here: on a line from the copy, and in
   * what it reads, the data is taken for the topic of that name; what the queue writes to the copy is taken for data of the copy.
   */
  const useOf = (e: AccessEntry): { key: string; use: TopicUse } | null => {
    const line = e.relationshipId;
    if (topics.has(e.columnKey)) return { key: e.columnKey, use: { line, by: e.actingId, ops: e.ops, legacy: e.legacy } };
    const group = groupOf.get(e.columnKey);
    if (group === "listed" || !isQueue(idx, e.actingId)) return null;
    const isTopic = group === "not-listed" || idx.relationships.get(e.relationshipId)?.sourceId === e.holderId;
    const ops = isTopic ? e.ops : e.ops.replace(/[^R]/g, "");
    return ops ? { key: topic(e.actingId, e.asset).key, use: { line, by: e.holderId, ops, legacy: e.legacy } } : null;
  };
  const uses = facts.entries.map(useOf);
  const byName = groupBy(topics.values(), (t) => inContainer(idx, t));
  /**
   * The topic that an unlisted one is: what its container lists under the name, else the only part of the container that does, else,
   * when nothing there lists it, the first one that a line names. Undefined when several parts list it.
   */
  const oneOf = remembered((at) => {
    const same = byName.get(at) ?? [];
    const container = same[0] ? containerOf(idx, same[0].holderId) : null;
    const known = same.filter((t) => t.isListed);
    return known.find((t) => t.holderId === container) ?? (known.length > 1 ? undefined : (known[0] ?? same[0]));
  });
  for (const [key, t] of topics) if (!t.isListed) topics.set(key, oneOf(inContainer(idx, t)) ?? t);
  for (const x of uses) if (x) topics.get(x.key)?.uses.push(x.use);
  const of = groupBy(new Set(topics.values()), (t) => t.holderId);
  return [...idx.elements.keys()].flatMap((id) => of.get(id) ?? []);
}

/**
 * The containers that are a queue by their technology only, where that hides topics: they hold data that is not called a topic, or have
 * a line without letters.
 */
function unclearQueues(idx: Index, facts: AccessFacts): string[] {
  const maybe = new Set([...idx.elements.keys()].filter((id) => idx.kindOf(id) === "container" && !symbolOf(idx, id) && namesQueue(idx, id)));
  if (!maybe.size) return [];
  const holds = groupBy(facts.columns, (c) => containerOf(idx, c.holderId) ?? c.holderId);
  const silent = new Set(withoutLetters(idx, facts).flatMap((r) => [r.sourceId, r.destinationId].map((id) => containerOf(idx, id) ?? id)));
  // All it holds is called a topic: those are looked at.
  return [...maybe].filter((id) => holds.get(id)?.some((c) => c.kind !== "topic") ?? silent.has(id));
}

/** The lines behind what is said of some topics. */
const linesOf = (topics: Iterable<Topic>): string[] => [...topics].flatMap((t) => t.uses.map((u) => u.line));

/** `unclearQueues` as a reason why the rule about topics did not see everything. */
function unclearQueueReasons(idx: Index, facts: AccessFacts, rule: RuleId): NotRun[] {
  const queues = unclearQueues(idx, facts);
  if (!queues.length) return [];
  return [
    {
      rules: [rule],
      reason: `${plural(queues.length, "container has", "containers have")} the technology of a queue but no symbol, so dp does not take what ${queues.length === 1 ? "it holds" : "they hold"} for topics: ${namesOf(idx, queues)}. Choose the symbol Queue / stream, or the one that fits.`,
      restsOn: restingAround(idx, queues),
    },
  ];
}

/** The lines that name no data. */
function withoutLetters(idx: Index, facts: AccessFacts): Relationship[] {
  const lettered = new Set(facts.entries.map((e) => e.relationshipId));
  return [...idx.relationships.values()].filter((r) => !lettered.has(r.id));
}

// ------------------------------------------------------------------ events in a loop

const isRead = (u: { ops: string }): boolean => u.ops.includes("R");
/** Sends something to the topic. Taking events out of it (D alone) sends nothing. */
const isSent = (u: { ops: string }): boolean => /[CU]/.test(u.ops);

/**
 * The whole systems whose own lines read or write topics, where events would go round if those lines were of the container that has the
 * others: with such a system and its containers taken as one, there is a loop with a topic that is in none of the loops found.
 */
function loopsOverSystems(idx: Index, topics: ReadonlyMap<string, Topic>, found: ReadonlyMap<string, unknown>): string[] {
  const whole = new Set([...topics.values()].flatMap((t) => t.uses.flatMap((u) => (isWholeSystem(idx, u.by) ? [u.by] : []))));
  if (!whole.size) return [];
  const edges: [string, string][] = [];
  for (const [node, t] of topics) {
    for (const u of t.uses) {
      const top = idx.elements.has(u.by) ? idx.top(u.by) : u.by;
      const box = whole.has(top) ? top : boxOf(idx, u.by);
      if (box === null) continue;
      if (isRead(u)) edges.push([node, `box ${box}`]);
      if (isSent(u)) edges.push([`box ${box}`, node]);
    }
  }
  const open = new Set(
    coupling(edges)
      .cycles.filter((c) => c.some((m) => topics.has(m) && !found.has(m)))
      .flat(),
  );
  return modelOrder(idx)([...whole].filter((id) => open.has(`box ${id}`)));
}

/** Containers on the way round that the text names before it counts the rest. */
const LOOP_NAMES = 3;

/**
 * Loops of events: topics and containers that each lead to every other one, where a container leads to what it writes (C, U) and a topic
 * to who reads it (R). Each loop is found once, at its first topic, with the shortest way round from there.
 */
function eventLoops(idx: Index, facts: AccessFacts): ProducerResult {
  const rule = "runtime/event-loop";
  const topics = new Map(topicsOf(idx, facts).map((t) => [`topic ${t.key}`, t]));
  const edges: [string, string][] = [];
  const letters = new Map<string, Letters>();
  for (const [node, t] of topics) {
    for (const u of t.uses) {
      const box = boxOf(idx, u.by);
      if (box === null) continue;
      if (isRead(u)) edges.push([node, `box ${box}`]);
      if (!isSent(u)) continue;
      edges.push([`box ${box}`, node]);
      const key = JSON.stringify([box, node]);
      const l = letters.get(key) ?? new Letters();
      letters.set(key, l);
      // What it reads is said for the topic before it on the way round.
      l.add({ ops: u.ops.replace("R", ""), legacy: u.legacy });
    }
  }
  const { cycles, outOf } = coupling(edges);
  const loopOf = new Map(cycles.flatMap((members) => members.map((m): [string, string[]] => [m, members])));
  const done = new Set<string[]>();
  const found: Found[] = [];
  for (const [node, first] of topics) {
    const members = loopOf.get(node);
    if (!members || done.has(members)) continue;
    done.add(members);
    const way = wayRound(outOf, new Set(members), node);
    /** Topic, box, topic, box: each box reads the topic before it and writes the one after it, the last one the first topic. */
    const hops = way.flatMap((m, i) => {
      const reads = topics.get(m);
      const writes = topics.get(way[i + 2] ?? node);
      const box = way[i + 1]?.slice("box ".length);
      return reads && writes && box !== undefined ? [{ reads, box, writes }] : [];
    });
    const boxes = hops.map((h) => h.box);
    const more = boxes.length - LOOP_NAMES;
    const round = `${hops
      .slice(0, LOOP_NAMES)
      .map((h) => `"${h.reads.name}" → ${nameIn(idx, h.box)}`)
      .join(" → ")}${more > 0 ? ` → ${more} more` : ""} → "${first.name}"`;
    const [only] = hops;
    const alone = hops.length === 1 && only;
    const what = alone ? `"${nameIn(idx, only.box)}" reads the topic "${first.name}" and writes to it` : `Events can go round in a loop from the topic "${first.name}" back to it`;
    const rest = members.length - way.length;
    const holders = groupBy(
      hops.map((h) => h.reads),
      (t) => t.holderId,
    );
    found.push({
      rule,
      target: { type: "element", id: first.holderId },
      facts: [first.name],
      title: what,
      detail: `${alone ? "" : `The way round: ${round}. `}One event can then start itself again and never stop. Make sure that something ends it, for example a check whether the event was seen before, and acknowledge this with that reason.${rest > 0 ? ` ${plural(rest, "more container or topic is", "more containers and topics are")} on loops joined with this one: they are one finding.` : ""}`,
      evidence: listed([
        ...hops.map((h) => {
          const wrote = letters.get(JSON.stringify([h.box, `topic ${h.writes.key}`]))?.words(`"${h.writes.name}"`);
          return { element: h.box, fact: `reads "${h.reads.name}"; ${wrote ?? `writes "${h.writes.name}"`}` };
        }),
        ...[...holders].map(([element, held]) => ({ element, fact: `holds ${firstNames(held.map((t) => `"${t.name}"`))}` })),
      ]),
      // Those on the loops joined with this one too: the text only counts them.
      involved: members.flatMap((m) => (m.startsWith("box ") ? [m.slice("box ".length)] : (topics.get(m)?.holderId ?? []))),
      restsOn: resting(linesOf(members.flatMap((m) => topics.get(m) ?? []))),
      line: `${what}${alone ? "" : ` (${round})`}: make sure that something ends it.`,
    });
  }

  // A line between a queue and a container that has no letters: nobody can tell which way the events go.
  const holding = new Set([...topics.values()].map((t) => containerOf(idx, t.holderId) ?? t.holderId));
  const queueAt = remembered((end) => {
    const container = containerOf(idx, end);
    // One that has no symbol is a queue all the same when it has the technology of one and holds topics.
    return withSymbol(idx, end, "queue") ?? (container !== null && holding.has(container) && !symbolOf(idx, container) && namesQueue(idx, container) ? container : null);
  });
  const atQueue = (end: string, other: string): boolean => {
    const queue = queueAt(end);
    return queue !== null && other !== queue && !isInside(idx, other, queue) && (boxOf(idx, other) !== null || isWholeSystem(idx, other));
  };
  const silent = withoutLetters(idx, facts).filter((r) => atQueue(r.sourceId, r.destinationId) || atQueue(r.destinationId, r.sourceId));
  const reasons: NotRun[] = [];
  if (silent.length)
    reasons.push({
      rules: [rule],
      reason: `${plural(silent.length, "line between a container and a queue has", "lines between a container and a queue have")} no data letters, so dp cannot tell whether events go round over ${silent.length === 1 ? "it" : "them"}: ${firstNames(silent.map((r) => lineName(idx, r)))}. Choose the letters: R reads, C and U write.`,
      restsOn: resting(silent.map((r) => r.id)),
    });
  const systems = loopsOverSystems(idx, topics, loopOf);
  if (systems.length)
    reasons.push({
      rules: [rule],
      reason: `${plural(systems.length, "whole software system reads or writes", "whole software systems read or write")} topics, and the model does not say which of the containers does, so dp cannot tell whether events go round in a loop there: ${namesOf(idx, systems)}. Draw the lines at the container.`,
      // The loop would go through topics that these do not name.
      restsOn: resting([...systems, ...linesOf(topics.values())]),
    });
  reasons.push(...unclearQueueReasons(idx, facts, rule));
  return { rules: [rule], found, notRun: reasons };
}

// ------------------------------------------------------------------ topics nobody reads

const unreadLine = oneLine((n) => `Nothing reads ${plural(n, "topic")} that something writes to`);

/**
 * Topics that something writes to (C, U) and nothing reads (R), whoever that would be: a person and a whole system read too. Not told
 * when the reader may be there all the same: a line at the holder has no letters, the holder is external or a linked catalog copy, or
 * something reads a topic of that name at another place of the same queue.
 */
function unreadTopics(idx: Index, facts: AccessFacts): ProducerResult {
  const rule = "runtime/unread-topic";
  const topics = topicsOf(idx, facts);
  const readHere = new Map<string, { listed: boolean; unlisted: boolean }>();
  for (const t of topics) {
    if (!t.uses.some(isRead)) continue;
    const at = readHere.get(inContainer(idx, t)) ?? { listed: false, unlisted: false };
    readHere.set(inContainer(idx, t), at);
    at[t.isListed ? "listed" : "unlisted"] = true;
  }
  /** Two that a part lists each are two topics; one that only a line names may be either. */
  const isReadBeside = (t: Topic): boolean => {
    const at = readHere.get(inContainer(idx, t));
    return at !== undefined && (at.unlisted || !t.isListed);
  };
  const reasons = unclearQueueReasons(idx, facts, rule);
  /** The elements with a line from outside that has no letters, at the element itself or at a component in it. */
  const silent = { itself: new Set<string>(), inside: new Set<string>() };
  for (const r of withoutLetters(idx, facts)) {
    for (const [end, other] of [
      [r.sourceId, r.destinationId],
      [r.destinationId, r.sourceId],
    ] as const) {
      if (!isInside(idx, other, end)) silent.itself.add(end);
      const container = containerOf(idx, end);
      if (container !== null && other !== container && !isInside(idx, other, container)) silent.inside.add(container);
    }
  }
  /** A line at the container of a topic that is a component may be one to that topic. */
  const mayBeRead = (holder: string): boolean => silent.itself.has(holder) || silent.inside.has(holder) || silent.itself.has(containerOf(idx, holder) ?? holder);
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const unsure: Topic[] = [];
  const beside: Topic[] = [];
  const named = (list: readonly Topic[]): string => firstNames(list.map((t) => `"${t.name}" of "${nameIn(idx, t.holderId)}"`));
  /** A line at the container of what holds the topic may be the one to it. */
  const around = (list: readonly Topic[]) => restingAround(idx, new Set(list.flatMap((t) => [t.holderId, containerOf(idx, t.holderId) ?? t.holderId])));
  const inOrder = modelOrder(idx);
  for (const t of topics) {
    // What nothing is known to write is no finding; a line without letters may be the writer as well as the reader.
    if (t.uses.some(isRead) || !(t.uses.some(isSent) || mayBeRead(t.holderId))) continue;
    const key: FindingKey = { rule, target: { type: "element", id: t.holderId }, facts: [t.name] };
    const holder = nameIn(idx, t.holderId);
    if (idx.isExternal(t.holderId) || isLinked(idx, t.holderId)) {
      skipped.push(key);
      continue;
    }
    if (mayBeRead(t.holderId)) {
      skipped.push(key);
      unsure.push(t);
      continue;
    }
    if (isReadBeside(t)) {
      skipped.push(key);
      beside.push(t);
      continue;
    }
    const by = new Map<string, Letters>();
    for (const u of t.uses) {
      if (!isSent(u)) continue;
      const who = boxOf(idx, u.by) ?? u.by;
      const letters = by.get(who) ?? new Letters();
      by.set(who, letters);
      letters.add(u);
    }
    const writers = inOrder([...by.keys()]);
    found.push({
      ...key,
      title: `Nothing reads the topic "${t.name}" of "${holder}"`,
      detail: `Who writes to it: ${namesOf(idx, writers)}. No line has the letter R on it. Draw what reads it, or stop sending the events.`,
      evidence: listed(writers.map((element) => ({ element, fact: by.get(element)?.words() }))),
      involved: writers,
      restsOn: resting(linesOf([t])),
      line: inGroup(unreadLine, `"${t.name}" of ${holder}`),
    });
  }
  if (beside.length)
    reasons.unshift({
      rules: [rule],
      reason: `Nothing seems to read ${plural(beside.length, "topic")}, but something reads one of that name at another part of the same queue, and the model does not say whether it is the same: ${named(beside)}. Draw both lines at the part that holds the topic.`,
      restsOn: around(beside),
    });
  if (unsure.length)
    reasons.unshift({
      rules: [rule],
      reason: `Nothing seems to read ${plural(unsure.length, "topic")}, but a line at ${unsure.length === 1 ? "its holder" : "their holders"} has no data letters and may be the reader: ${named(unsure)}. Choose the letters on those lines.`,
      restsOn: around(unsure),
    });
  return { rules: [rule], found, skipped, notRun: reasons };
}

export function runtimeChecks(ctx: RuleContext): Check[] {
  return [
    withIndex(ctx.index, ["runtime/chatty-pair"], (idx) => chattyPairs(idx, limitOf(ctx, "runtime/chatty-pair", "from"))),
    withIndex(ctx.index, ["runtime/long-chain"], (idx) => longChains(ctx.workspace, idx, limitOf(ctx, "runtime/long-chain", "from"))),
    withIndex(ctx.index, ["runtime/event-loop"], (idx) => eventLoops(idx, ctx.held())),
    withIndex(ctx.index, ["runtime/unread-topic"], (idx) => unreadTopics(idx, ctx.held())),
  ];
}

/**
 * The topics of a model, and what its lines say about each (Waves 8 and 13): for the rules about events (src/core/rules/runtime.ts) and
 * for who reads what a service publishes (src/core/impact.ts). A topic is data that a queue holds, or data of the kind "topic" wherever
 * it is; `topicsOf` says when two names in a model are the one topic.
 */

import type { Index } from "./modelEdits.js";
import { containerOf, dataInOrder, groupBy, remembered, withSymbol, type AccessFacts } from "./rules/context.js";
import { accessColumnKey, type AccessEntry } from "../shared/dataAccess.js";

/** A topic: data that a queue holds, or data of the kind "topic" wherever it is. */
export interface Topic {
  key: string;
  holderId: string;
  name: string;
  /** Whether the element lists it; one that only lines name is not told from another of its name in the same container. */
  isListed: boolean;
  /** What each line says about it, with the element whose letters they are. */
  uses: TopicUse[];
}

export interface TopicUse {
  /** The relationship. */
  line: string;
  by: string;
  ops: string;
  legacy: boolean;
}

/** A topic by its name within a container, whichever part of it holds the topic. */
export const inContainer = (idx: Index, { holderId, name }: Pick<Topic, "holderId" | "name">): string => accessColumnKey(containerOf(idx, holderId) ?? holderId, name);

const isQueue = (idx: Index, id: string): boolean => withSymbol(idx, id, "queue") !== null;

/**
 * The topics in the model's order, each holder's as it lists them. Of data that neither end of a line lists the Data access page takes
 * the end the line points to for the holder; between a queue and something else it is the queue, whichever way the line points. A line
 * to a part of a queue may name a topic that the queue lists, or the other way round: that is the one topic, not a second one. So are
 * those that only lines name, at the queue and at its parts.
 */
export function topicsOf(idx: Index, facts: AccessFacts): Topic[] {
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

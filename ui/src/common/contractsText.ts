/**
 * What the page alone says and works out of contracts (Wave 13): a state as an icon and a word, the order of rows, which items
 * need a look, which item answers a finding, and what is marked on the diagram. The words that the server and the CLI share are
 * src/shared/contractText.ts. Pure.
 */

import type { ContractItem, ContractRef, ContractRow, ContractsResponse, ContractState } from "../../../src/shared/types.js";

/** A state in a few words; the sentence of an item (`ContractItem.text`) says the rest. */
export const STATE_WORD: Readonly<Record<ContractState, string>> = {
  breaking: "Breaking change",
  changed: "Changed",
  unreadable: "Cannot read",
  "not-checked": "Not looked at",
  unchecked: "Not checked yet",
  same: "As checked",
};

export const STATE_ICON: Readonly<Record<ContractState, string>> = {
  breaking: "warning",
  changed: "restart",
  unreadable: "close",
  "not-checked": "eyeOff",
  unchecked: "eye",
  same: "check",
};

/** What needs a person first. */
const ORDER: readonly ContractState[] = ["breaking", "changed", "unreadable", "not-checked", "unchecked", "same"];
export const byState = (a: { state: ContractState }, b: { state: ContractState }): number => ORDER.indexOf(a.state) - ORDER.indexOf(b.state);

/** Changed since it was checked, with a finding that says so (none when the project switched the rule off) and that nobody acknowledged. */
export const isToLookAt = (i: Pick<ContractItem, "state" | "finding" | "acknowledged">): boolean => (i.state === "breaking" || i.state === "changed") && i.finding !== null && !i.acknowledged;

/** Whether "Mark as checked" can be asked for: dp could look, and the mark would say something new. */
export const isMarkable = (i: Pick<ContractItem, "state" | "hash">): boolean => i.hash !== null && (i.state === "breaking" || i.state === "changed" || i.state === "unchecked");

/** What a mark request sends of items: each exactly as it was received. */
export const toSend = (items: readonly ContractItem[]): { id: string; hash: string | null }[] => items.map((i) => ({ id: i.id, hash: i.hash }));

/** One contract entry as it is told apart from the others of its relationship. */
export const refKey = (r: ContractRef): string => JSON.stringify([r.kind, r.file ?? "", r.pointer ?? "", r.direction ?? ""]);

/** The answer's row of a stored entry; undefined while it is not known, or when this person may not see it. */
export const rowOf = (data: ContractsResponse | null, relationshipId: string, ref: ContractRef): ContractRow | undefined =>
  data?.contracts.find((c) => c.relationshipId === relationshipId && refKey(c.ref) === refKey(ref));

export interface UsedItem {
  row: ContractRow;
  item: ContractItem;
}

/** Every item of one relationship as a consumer, each once: the same file on two relationships gives the same item in both rows. Its own contracts come first. */
function itemsAt(data: ContractsResponse | null, relationshipId: string): UsedItem[] {
  const own = (row: ContractRow): number => Number(row.relationshipId === relationshipId);
  const rows = [...(data?.contracts ?? [])].sort((a, b) => own(b) - own(a));
  const out = new Map<string, UsedItem>();
  for (const row of rows) for (const item of row.items) if (item.consumer.relationshipId === relationshipId && !out.has(item.id)) out.set(item.id, { row, item });
  return [...out.values()];
}

/** What a relationship uses of contracts that only others carry, the ones to look at first. */
export const usedBy = (data: ContractsResponse | null, relationshipId: string): UsedItem[] =>
  itemsAt(data, relationshipId)
    .filter(({ row }) => row.relationshipId !== relationshipId)
    .sort((a, b) => byState(a.item, b.item));

/** The items of one relationship as a consumer that can be marked, from every contract: what one "Mark all" sends. */
export const markableOf = (data: ContractsResponse | null, relationshipId: string): ContractItem[] => itemsAt(data, relationshipId).flatMap(({ item }) => (isMarkable(item) ? [item] : []));

/** The consumers of a contract in the order shown: the relationship itself first, then by what needs a look. */
export const consumersInOrder = (row: ContractRow): ContractItem[] =>
  [...row.items].sort((a, b) => Number(b.consumer.relationshipId === row.relationshipId) - Number(a.consumer.relationshipId === row.relationshipId) || byState(a, b));

/** The items that a finding is about and that can be marked as checked: all of one relationship, each once. One finding can be about several. */
export function itemsOfFinding(data: ContractsResponse | null, finding: string): ContractItem[] {
  const line = data?.contracts.flatMap((row) => row.items).find((i) => i.finding === finding)?.consumer.relationshipId;
  return line === undefined ? [] : markableOf(data, line).filter((i) => i.finding === finding);
}

/** The two findings that a person answers by looking, and that a role with a "Cannot see" list cannot acknowledge (none of `contract/`). */
export const isContractRule = (rule: string): boolean => rule.startsWith("contract/");

export type ContractMarkKind = "breaking" | "changed";

/** The relationships that use something that changed, each with the worse of what it has. */
export function lineMarks(data: ContractsResponse | null): Map<string, ContractMarkKind> {
  const out = new Map<string, ContractMarkKind>();
  for (const row of data?.contracts ?? []) {
    for (const i of row.items) {
      if (!isToLookAt(i) || out.get(i.consumer.relationshipId) === "breaking") continue;
      out.set(i.consumer.relationshipId, i.state as ContractMarkKind);
    }
  }
  return out;
}

export interface DiagramContractMarks {
  /** By the ID of a line of the diagram; `relationshipId`: the one whose Contract section a click opens. */
  edges: ReadonlyMap<string, { kind: ContractMarkKind; relationshipId: string }>;
  /** By the ID of a box. */
  nodes: ReadonlyMap<string, ContractMarkKind>;
}

/**
 * What a diagram shows: a line that stands for a relationship with something to look at, and the box of the consumer of such a
 * line (the element itself, or the nearest box around it that the diagram draws).
 */
export function diagramContractMarks(
  data: ContractsResponse | null,
  edges: readonly { id: string; relationshipIds: readonly string[]; ghost?: boolean }[],
  nodeIds: ReadonlySet<string>,
  parentOf: (id: string) => string | null | undefined,
): DiagramContractMarks {
  const marks = lineMarks(data);
  const out = { edges: new Map<string, { kind: ContractMarkKind; relationshipId: string }>(), nodes: new Map<string, ContractMarkKind>() };
  if (!marks.size) return out;
  for (const e of edges) {
    if (e.ghost) continue;
    const mine = e.relationshipIds.filter((id) => marks.has(id));
    const first = mine.find((id) => marks.get(id) === "breaking") ?? mine[0];
    if (first !== undefined) out.edges.set(e.id, { kind: marks.get(first)!, relationshipId: first });
  }
  // The boxes follow the lines that are drawn: a box says nothing that no line of this diagram says.
  const drawn = new Set([...out.edges.keys()].flatMap((id) => edges.find((e) => e.id === id)!.relationshipIds));
  for (const row of data!.contracts) {
    for (const i of row.items) {
      if (!isToLookAt(i) || !drawn.has(i.consumer.relationshipId)) continue;
      let box: string | null | undefined = i.consumer.elementId;
      while (box && !nodeIds.has(box)) box = parentOf(box);
      if (box && out.nodes.get(box) !== "breaking") out.nodes.set(box, i.state as ContractMarkKind);
    }
  }
  return out;
}

/** What the badge of a line or a box says to the ear and on hover. */
export const badgeWords = (kind: ContractMarkKind): string => (kind === "breaking" ? "Contract changed in a way that can break the one who uses it" : "Contract changed, impact unknown");

export const checkedWords = (checked: { by?: string; date: string }): string => `Checked${checked.by ? ` by ${checked.by}` : ""} on ${checked.date}`;

export const cannotTellWords = (n: number): string =>
  `dp cannot tell whether ${n === 1 ? "1 more relationship uses" : `${n} more relationships use`} this: no endpoints and no data letters, or an end at a whole system.`;

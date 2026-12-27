/**
 * Who uses what a contract describes, and who should hear of a change to it (Wave 13). Pure: a model and what is known of its data in,
 * no file; what stands in a contract file is asked of the caller (`ContractFiles`).
 *
 * The output of a service is what it answers, the messages it publishes and the data it writes, so its users are found by endpoints and
 * data letters. The way a line points says only which end offers an API, and who gets a message on a line without letters. A contract
 * describes one of two things:
 *
 * - **An API** (`openapi`; any other kind with the direction `request` or `response`, or with none on a line that says nothing of data).
 *   The service is the end the line points to, as the container it is or is in. Its users are the line that has the contract, and every
 *   other line to that container whose endpoints name an operation of it (`operationsFor` in endpoints.ts). An OpenAPI contract without a
 *   pointer covers all operations of the file, and each line has those that its own endpoints name. A schema or a sample covers the
 *   endpoints of its own line. A line inside the container uses nothing of it, unless the contract is on it.
 * - **Data** (the direction `message` or `data`, or a sample with none on a line with data letters). By the letters, as `accessFacts` and
 *   `topicsOf` read them: C and U write, R reads, D alone sends nothing. The contract covers what its line writes; when it writes nothing,
 *   what it reads. The producers are all who write it, the users all who read it, but not one who reads only what it alone writes. With no
 *   letters on its line it is a direct message, and the user is the end the line points to.
 *
 * A line that has the same contract itself (the same file, pointer and direction) uses it there, and is not listed at the others too.
 *
 * What the model does not say is counted, never guessed (`cannotTell`): a line to the container with no endpoints; a line that stops at
 * the whole system the container is in (or, when the contract is about a whole system, one that leads to a container of it) and does not
 * say with its endpoints that it is about something else; a line at the holder of the data with no letters, of somebody of whom nothing
 * is known; a direct message to a queue or to something that holds data; and, for an OpenAPI file that cannot be read, every line but
 * the contract's own. Two lines that say nothing are left out of that: a person's, who uses a screen and no API or topic, and one at the
 * whole system when another line says which part of it the same two are joined at.
 *
 * `consumersToTell` compares two versions of a model. It names those who use what changed and did not change themselves; the line that
 * was changed is never told, nor a line that is new, nor one whose mark says that it was checked as it is now.
 *
 * All lists are in the order of the model, or sorted, so the same model gives the same answer. Lines are looked up by the box at their
 * end, once, and nothing is worked out before a contract asks for it.
 */

import { byText } from "./contractCanon.js";
import { CONTRACT_KEY, contractKey, isContractKind, isSamePlace, pointerKey, storedContracts, storedMarks, type StoredMark } from "./contractData.js";
import { operationFinder, type ContractOperation } from "./contractShape.js";
import type { Snapshot } from "./diff.js";
import { endpointKey, operationsFor } from "./endpoints.js";
import { ACCESS_KEY, accessOf, buildIndex, DATA_KEY, ENDPOINTS_KEY, EXAMPLE_KEY, FORMAT_KEY, getJson, type Index } from "./modelEdits.js";
import { accessFacts, containerOf, groupBy, isInside, isWholeSystem, namesQueue, withSymbol, type AccessFacts } from "./rules/context.js";
import { inContainer, topicsOf, type TopicUse } from "./topics.js";
import { isObj, str } from "./util.js";
import type { Relationship } from "./workspace.js";
import { operationOfPointer } from "../shared/contractText.js";
import { accessWords } from "../shared/dataAccess.js";
import type { ConsumersToTell, ContractRef, Endpoint } from "../shared/types.js";

/** What stands in the contract files of one version of the code. */
export interface ContractFiles {
  /** All operations of an OpenAPI file; null when dp cannot read it, or may not. */
  operations: (ref: ContractRef) => readonly ContractOperation[] | null;
  /** The fingerprint of one operation, schema or sample (for `openapi` the pointer is always there); null when there is none. */
  fingerprint: (ref: ContractRef) => string | null;
  /** Whether the time for it is over: what is asked from then on is not told of. */
  isOver?: () => boolean;
}

/** What an `ImpactIndex` may leave out. */
export interface ImpactLimits {
  /** Whether a line or an element is hidden from the person this is for: it changes nothing in who uses something or may use it, which would tell of it. */
  isHidden?: (id: string) => boolean;
  /** Whether the time is over: nobody is looked for any more, and the caller says that it was cut short. */
  isOver?: () => boolean;
}

/** One line that uses what a contract describes. */
export interface ContractUser {
  relationshipId: string;
  /** The element at its end that uses it, as drawn. */
  elementId: string;
  /** Of an OpenAPI file: the operations it uses. */
  operations: readonly ContractOperation[];
  /** Of another contract about an API: the endpoints of the contract's line that this line names too (on that line itself, all of them). */
  endpoints: readonly Endpoint[];
  /** Of data: the names of what it reads. */
  data: readonly string[];
}

/** One contract of a line, with those who make and who use what it describes. */
export interface ContractImpact {
  relationshipId: string;
  ref: ContractRef;
  /** Whose output or input it is: containers, and what is in none, by ID. */
  producers: string[];
  /** Of data: the names of what it covers; none for a direct message. */
  data: string[];
  /** The contract's own line first when it is one of them. */
  users: ContractUser[];
  /** Lines with endpoints that name no operation of the OpenAPI file, although it was read. On the contract's own line that is a mistake; on another one the endpoint may be of another file, or of an operation that is gone. */
  unmatched: { relationshipId: string; elementId: string; endpoints: Endpoint[] }[];
  /** The lines that may use it, where the model does not say. */
  cannotTell: string[];
  /** The lines that say who makes it, and the elements that hold it. */
  restsOn: string[];
}

/** A piece of data, wherever in a container it is held, and what each line does with it. */
interface DataItem {
  name: string;
  holderIds: Set<string>;
  uses: TopicUse[];
}

const isRead = (u: { ops: string }): boolean => u.ops.includes("R");
/** Sends something. Taking data out (D alone) sends nothing. */
const isSent = (u: { ops: string }): boolean => /[CU]/.test(u.ops);

/** The endpoints of a line; what a file edited by hand has that is none is left out. */
export const endpointsOf = (r: Relationship): Endpoint[] =>
  getJson<unknown>(r, ENDPOINTS_KEY).flatMap((e) => (isObj(e) && typeof e.path === "string" && e.path ? [{ method: str(e.method).toUpperCase() || "*", path: e.path }] : []));

/** An endpoint in words: "POST /api/orders", and without the method when it is any. */
export const endpointWords = ({ method, path }: Endpoint): string => (method === "*" ? path : `${method} ${path}`);

/** The operation that a contract points at, as its pointer says it. */
function operationOf(pointer: string): ContractOperation {
  return { ...(operationOfPointer(pointer) ?? { method: "", path: "" }), pointer, bases: [] };
}

/** A line that uses something with the end it starts from. */
const userOf = (r: Relationship, uses: Partial<ContractUser>): ContractUser => ({ relationshipId: r.id, elementId: r.sourceId, operations: [], endpoints: [], data: [], ...uses });

/** `make`, called once, when it is first asked for. */
function once<T>(make: () => T): () => T {
  let made: { value: T } | null = null;
  return () => (made ??= { value: make() }).value;
}

const NONE: readonly ContractOperation[] = [];

/** What an OpenAPI contract covers: one operation when it has a pointer, else all of the file, or null when the file cannot be read. */
interface OpenApiUse {
  only: ContractOperation | null;
  all: readonly ContractOperation[] | null;
  /** Which operations of the file an endpoint is about, the one of the pointer included when it is not in the file. */
  named: (ep: Endpoint) => readonly ContractOperation[];
}

/** Who uses what in one version of a model. */
export class ImpactIndex {
  private readonly endpoints = new Map<string, Endpoint[]>();
  private readonly keys = new Map<string, ReadonlySet<string>>();
  private readonly files = new Map<string, OpenApiUse>();
  private readonly matchers = new Map<readonly ContractOperation[], OpenApiUse["named"]>();
  /** Of an OpenAPI contract, by service: who uses it beside the lines that have it. */
  private readonly others = new Map<string, Pick<ContractImpact, "users" | "unmatched" | "cannotTell">>();
  private readonly isHidden: (id: string) => boolean;
  private readonly isOver: () => boolean;

  constructor(
    readonly idx: Index,
    private readonly operations: ContractFiles["operations"],
    /** What the lines say of data (`RuleContext.held`, or `heldFacts`). */
    private readonly facts: () => AccessFacts,
    { isHidden = () => false, isOver = () => false }: ImpactLimits = {},
  ) {
    this.isHidden = isHidden;
    this.isOver = isOver;
  }

  /** The container an element is or is in; itself when it is in none. */
  boxAt(id: string): string {
    return containerOf(this.idx, id) ?? id;
  }

  /** The lines at each box, by either end. */
  private readonly at = once(() => {
    const to = new Map<string, Relationship[]>();
    const from = new Map<string, Relationship[]>();
    const add = (map: Map<string, Relationship[]>, id: string, r: Relationship): void => {
      const list = map.get(id);
      if (list) list.push(r);
      else map.set(id, [r]);
    };
    for (const r of this.idx.relationships.values()) {
      add(to, this.boxAt(r.destinationId), r);
      add(from, this.boxAt(r.sourceId), r);
    }
    return { to, from };
  });

  /** The data of the model, by container and name, and what each line has to do with. */
  private readonly data = once(() => {
    const facts = this.facts();
    const items = new Map<string, DataItem>();
    const add = (holderId: string, name: string, uses: readonly TopicUse[]): void => {
      const key = inContainer(this.idx, { holderId, name });
      const item = items.get(key) ?? { name, holderIds: new Set(), uses: [] };
      items.set(key, item);
      item.holderIds.add(holderId);
      for (const u of uses) item.uses.push(u);
    };
    const inTopic = new Set<string>();
    const nameOn = (line: string, name: string): string => JSON.stringify([line, name]);
    for (const t of topicsOf(this.idx, facts)) {
      add(t.holderId, t.name, t.uses);
      for (const u of t.uses) inTopic.add(nameOn(u.line, t.name));
    }
    for (const e of facts.entries) {
      if (!inTopic.has(nameOn(e.relationshipId, e.asset))) add(e.holderId, e.asset, [{ line: e.relationshipId, by: e.actingId, ops: e.ops, legacy: e.legacy }]);
    }
    const byLine = new Map<string, DataItem[]>();
    for (const item of items.values()) {
      for (const { line } of item.uses) {
        const list = byLine.get(line);
        if (!list) byLine.set(line, [item]);
        else if (!list.includes(item)) list.push(item);
      }
    }
    return { items, byLine, holders: new Set(facts.columns.filter((c) => !this.isHidden(c.holderId)).map((c) => this.boxAt(c.holderId))) };
  });

  /** The data of the model, by container and name (`inContainer`). */
  get items(): ReadonlyMap<string, Readonly<DataItem>> {
    return this.data().items;
  }

  /** The endpoints of a line of this model, read once: they are asked for once for each contract, or endpoint that went, of its service. */
  endpointsOf(r: Relationship): Endpoint[] {
    let list = this.endpoints.get(r.id);
    if (!list) this.endpoints.set(r.id, (list = endpointsOf(r)));
    return list;
  }

  /** Whether a line has the same contract: one of the same file, not a sample of its own. */
  private hasToo(line: string, ref: ContractRef): boolean {
    if (ref.file === undefined) return false;
    let keys = this.keys.get(line);
    if (!keys) this.keys.set(line, (keys = new Set(storedContracts(this.idx.relationships.get(line)).map(contractKey))));
    return keys.has(contractKey(ref));
  }

  private isPersons(line: Relationship): boolean {
    return [line.sourceId, line.destinationId].some((id) => this.idx.kindOf(id) === "person");
  }

  /** Each whole system with each box and system that a line joins to a part of it. */
  private readonly joined = once(() => {
    const out = new Set<string>();
    const add = (inner: string, other: string): void => {
      const top = this.idx.top(inner);
      if (top !== inner) for (const box of [this.boxAt(other), this.idx.top(other)]) if (box !== top) out.add(JSON.stringify([top, box]));
    };
    for (const r of this.idx.relationships.values()) {
      if (this.isHidden(r.id)) continue;
      add(r.sourceId, r.destinationId);
      add(r.destinationId, r.sourceId);
    }
    return out;
  });

  /** Whether other lines say which part of a whole system the other end of a line is joined to. */
  private isSaidInside(top: string, other: string): boolean {
    return this.joined().has(JSON.stringify([top, this.boxAt(other)]));
  }

  /** The other lines to a service: those to its container, and those that may be, because one end is a whole system. */
  linesTo(service: string, not?: string): { sure: Relationship[]; maybe: Relationship[] } {
    const { to } = this.at();
    const fromOutside = (list: readonly Relationship[] | undefined, box: string): Relationship[] =>
      (list ?? []).filter((r) => r.id !== not && r.sourceId !== box && this.boxAt(r.sourceId) !== box && !isInside(this.idx, r.sourceId, box) && !(this.isPersons(r) && !this.endpointsOf(r).length));
    const { idx } = this;
    const top = idx.elements.has(service) ? idx.top(service) : service;
    const toTop = (): Relationship[] => fromOutside(to.get(top), top).filter((r) => this.endpointsOf(r).length || !this.isSaidInside(top, r.sourceId));
    const maybe = top !== service ? toTop() : isWholeSystem(idx, service) ? idx.childrenOf(service).flatMap((c) => fromOutside(to.get(c), service)) : [];
    return { sure: fromOutside(to.get(service), service), maybe };
  }

  /** The contracts of the model, line by line. When the time is over on the way the rest is without anybody who makes or uses it. */
  contracts(): ContractImpact[] {
    const out: ContractImpact[] = [];
    for (const r of this.idx.relationships.values()) if (r.properties?.[CONTRACT_KEY]) for (const ref of storedContracts(r)) out.push(this.of(r, ref));
    return out;
  }

  /** Who makes and who uses what a contract on a line describes. */
  of(r: Relationship, ref: ContractRef): ContractImpact {
    const out: ContractImpact = { relationshipId: r.id, ref, producers: [], data: [], users: [], unmatched: [], cannotTell: [], restsOn: [] };
    if (this.isOver() || !isContractKind(ref.kind) || !this.idx.elements.has(r.sourceId) || !this.idx.elements.has(r.destinationId)) return out;
    const isData = ref.kind !== "openapi" && (ref.direction === "message" || ref.direction === "data" || (ref.direction === undefined && this.data().byLine.has(r.id)));
    if (isData) this.ofData(r, ref, out);
    else this.ofApi(r, ref, out);
    return out;
  }

  private ofApi(r: Relationship, ref: ContractRef, out: ContractImpact): void {
    const service = this.boxAt(r.destinationId);
    out.producers.push(service);
    const own = this.endpointsOf(r);
    if (ref.kind === "openapi") {
      const { only } = this.file(ref);
      const { operations, unmatched } = this.usedOf(ref, own);
      out.users.push(userOf(r, { operations: only ? [only] : operations }));
      if (unmatched.length) out.unmatched.push({ relationshipId: r.id, elementId: r.sourceId, endpoints: unmatched });
      const key = JSON.stringify([service, contractKey(ref)]);
      const others = this.others.get(key) ?? this.othersOf(service, ref);
      this.others.set(key, others);
      for (const u of others.users) out.users.push(u);
      for (const u of others.unmatched) out.unmatched.push(u);
      out.cannotTell = [...others.cannotTell];
      return;
    }
    out.users.push(userOf(r, { endpoints: own }));
    const named = operationsFor(own);
    const { sure, maybe } = this.linesTo(service, r.id);
    const look = (line: Relationship, isSure: boolean): void => {
      if (this.isOver() || this.hasToo(line.id, ref)) return;
      const theirs = this.endpointsOf(line);
      // One look for each of theirs, with a look at the clock: a file edited by hand can have thousands on both lines.
      const hit = new Set<Endpoint>();
      for (const x of theirs) {
        if (this.isOver()) return;
        for (const e of named(x)) hit.add(e);
      }
      const endpoints = own.filter((e) => hit.has(e));
      if (endpoints.length && isSure) out.users.push(userOf(line, { endpoints }));
      else if (endpoints.length || !own.length || !theirs.length) out.cannotTell.push(line.id);
    };
    for (const line of sure) look(line, true);
    for (const line of maybe) look(line, false);
  }

  private file(ref: ContractRef): OpenApiUse {
    const key = contractKey(ref);
    let use = this.files.get(key);
    if (!use) {
      const all = this.operations(ref);
      const only = ref.pointer ? ((all && operationFinder(all)(ref.pointer)) ?? operationOf(ref.pointer)) : null;
      const known = all ?? NONE;
      let named = this.matchers.get(known);
      if (!named) this.matchers.set(known, (named = operationsFor(known)));
      // The one it points at may be gone from the file, or the file not there: who names it uses it all the same.
      if (only?.path && !known.includes(only)) named = operationsFor([...known, only]);
      this.files.set(key, (use = { only, all, named }));
    }
    return use;
  }

  /** The operations of an OpenAPI contract's file that an endpoint is about, whatever the contract points at; null when it cannot be read. */
  inFile(ref: ContractRef, endpoint: Endpoint): readonly ContractOperation[] | null {
    const { all, named } = this.file({ ...ref, pointer: undefined });
    return all && named(endpoint);
  }

  /** The operations of an OpenAPI contract that endpoints name, and the endpoints that name none of the file. */
  private usedOf(ref: ContractRef, endpoints: readonly Endpoint[]): { operations: ContractOperation[]; unmatched: Endpoint[] } {
    const { only, all, named } = this.file(ref);
    const operations = new Set<ContractOperation>();
    const unmatched: Endpoint[] = [];
    for (const e of endpoints) {
      if (this.isOver()) break;
      const found = named(e);
      for (const op of found) operations.add(op);
      if (all && !found.length) unmatched.push(e);
    }
    if (only) return { operations: operations.has(only) ? [only] : [], unmatched: [] };
    return { operations: [...operations], unmatched };
  }

  /** Who uses an OpenAPI contract of a service beside the lines that have it: the same for each of those. */
  private othersOf(service: string, ref: ContractRef): Pick<ContractImpact, "users" | "unmatched" | "cannotTell"> {
    const out: Pick<ContractImpact, "users" | "unmatched" | "cannotTell"> = { users: [], unmatched: [], cannotTell: [] };
    const { only, all } = this.file(ref);
    const look = (line: Relationship, isSure: boolean): void => {
      if (this.isOver() || this.hasToo(line.id, ref)) return;
      const endpoints = this.endpointsOf(line);
      const { operations, unmatched } = this.usedOf(ref, endpoints);
      if (isSure && operations.length) out.users.push(userOf(line, { operations }));
      else if (operations.length || !endpoints.length || !(only || all)) out.cannotTell.push(line.id);
      if (isSure && unmatched.length) out.unmatched.push({ relationshipId: line.id, elementId: line.sourceId, endpoints: unmatched });
    };
    const { sure, maybe } = this.linesTo(service);
    for (const line of sure) look(line, true);
    for (const line of maybe) look(line, false);
    return out;
  }

  private ofData(r: Relationship, ref: ContractRef, out: ContractImpact): void {
    const { byLine, holders } = this.data();
    const mine = byLine.get(r.id);
    if (!mine) {
      const box = this.boxAt(r.destinationId);
      const isQueue = withSymbol(this.idx, r.destinationId, "queue") !== null || (this.idx.kindOf(box) === "container" && namesQueue(this.idx, box));
      out.producers.push(this.boxAt(r.sourceId));
      if (isQueue || holders.has(box)) out.cannotTell.push(r.id);
      else out.users.push({ ...userOf(r, {}), elementId: r.destinationId });
      return;
    }
    const does = (item: DataItem, what: (u: TopicUse) => boolean): boolean => item.uses.some((u) => u.line === r.id && what(u));
    const written = mine.filter((item) => does(item, isSent));
    const covered = written.length ? written : mine.filter((item) => does(item, isRead));
    const producers = new Set<string>();
    const rests = new Set<string>();
    const users = new Map<string, { elementId: string; data: Set<string> }>();
    for (const item of covered) {
      out.data.push(item.name);
      for (const id of item.holderIds) rests.add(id);
      const writers = new Set<string>();
      for (const u of item.uses) {
        if (!isSent(u)) continue;
        writers.add(this.boxAt(u.by));
        rests.add(u.line);
      }
      for (const w of writers) producers.add(w);
      for (const u of item.uses) {
        if (!isRead(u) || (writers.size === 1 && writers.has(this.boxAt(u.by)))) continue;
        const known = users.get(u.line) ?? { elementId: u.by, data: new Set() };
        users.set(u.line, known);
        known.data.add(item.name);
      }
    }
    out.producers = [...producers];
    out.restsOn = [...rests];
    const known = new Set([...producers, ...[...users].filter(([line]) => !this.isHidden(line)).map(([, u]) => this.boxAt(u.elementId))]);
    const own = users.get(r.id);
    users.delete(r.id);
    for (const [relationshipId, { elementId, data }] of [...(own ? [[r.id, own] as const] : []), ...users]) {
      if (relationshipId === r.id || !this.hasToo(relationshipId, ref)) out.users.push({ relationshipId, elementId, operations: [], endpoints: [], data: [...data] });
    }
    out.cannotTell = [...this.silentAt(covered, known)].filter((id) => id !== r.id && !this.hasToo(id, ref));
  }

  /** The lines that may read some data without saying so: those with no letters at what holds it, and at the whole system that is in, there also those that name data of this name. */
  private silentAt(items: readonly DataItem[], known: ReadonlySet<string>): Set<string> {
    const { to, from } = this.at();
    const { byLine } = this.data();
    const out = new Set<string>();
    for (const item of items) {
      for (const holder of new Set([...item.holderIds].map((id) => this.boxAt(id)))) {
        const top = this.idx.top(holder);
        for (const box of new Set([holder, top])) {
          for (const line of [...(to.get(box) ?? []), ...(from.get(box) ?? [])]) {
            const other = this.boxAt(line.destinationId) === box ? line.sourceId : line.destinationId;
            const said = byLine.get(line.id);
            const mayRead = said
              ? box !== holder && said.some((x) => x.name === item.name && x.uses.some((u) => u.line === line.id && isRead(u)))
              : !this.isPersons(line) && (box === holder || !this.isSaidInside(top, other));
            if (mayRead && other !== box && !known.has(this.boxAt(other)) && !isInside(this.idx, other, box)) out.add(line.id);
          }
        }
      }
    }
    return out;
  }
}

/** What the lines of a model say about data, for an `ImpactIndex` outside the checks; who can delete what is not worked out. */
export const heldFacts = (idx: Index): (() => AccessFacts) => once(() => accessFacts(idx, { always: true, maxSteps: 0 })!);

// ------------------------------------------------------------------ who should hear of a change

/** Who uses a contract, by relationship, and what of it each one uses; and the data it is of. */
interface Coverage {
  users: Map<string, Set<string>>;
  data: Set<string>;
}

/** The names of the data that an element lists itself. */
const dataOf = (idx: Index, id: string): string[] => getJson<unknown>(idx.elements.get(id), DATA_KEY).flatMap((d) => (isObj(d) && typeof d.name === "string" && d.name ? [d.name] : []));

/** What a user uses, in words, one for each operation, endpoint or piece of data; `other` where there is none. */
const usedBy = (u: ContractUser, other: string): string[] => {
  const what = [...u.operations.filter((op) => op.path).map(endpointWords), ...u.endpoints.map(endpointWords), ...u.data];
  return what.length ? what : [other];
};

/**
 * Who should hear of what changed between two versions of a model: one row for each producer, thing and reason, with those who use it
 * and still do. Told is of
 * - a contract that a line had and has not any more, or not as it was;
 * - an endpoint that a line had and has not any more, where another line to the same service still names it;
 * - the example data or the data format of a line, where it had some;
 * - data that somebody writes in another way, or not any more, and data that its holder does not list any more;
 * - with `code`, a contract file that says something else for a line than it did.
 * Empty when there is nothing to tell. A row has no consumer only when a contract changed and the model does not say who uses it.
 */
export function consumersToTell(before: Pick<Snapshot, "workspace">, after: Pick<Snapshot, "workspace">, code?: { before: ContractFiles; after: ContractFiles }): ConsumersToTell[] {
  const [a, b] = [buildIndex(before.workspace), buildIndex(after.workspace)];
  const nothing: ContractFiles["operations"] = () => null;
  const isOver = (): boolean => !!(code?.before.isOver?.() || code?.after.isOver?.());
  const was = new ImpactIndex(a, code?.before.operations ?? nothing, heldFacts(a), { isOver });
  const is = new ImpactIndex(b, code?.after.operations ?? nothing, heldFacts(b), { isOver });
  /** The model as it is with the files as they were: who used an operation that is gone. */
  const wasInFile = code ? new ImpactIndex(b, code.before.operations, heldFacts(b), { isOver }) : is;
  const nameOf = (id: string): string => b.elements.get(id)?.name ?? a.elements.get(id)?.name ?? id;

  const rows = new Map<string, { row: ConsumersToTell; told: Set<string> }>();
  type User = Pick<ContractUser, "relationshipId" | "elementId">;
  /** `isSilentToo`: also when nobody is known to use it, but somebody may. */
  const tell = (producerId: string, what: string, why: string, users: readonly User[], cannotTell = 0, isSilentToo = false): void => {
    const consumers = users.filter((u) => a.relationships.has(u.relationshipId) && b.relationships.has(u.relationshipId));
    if (!consumers.length && !(isSilentToo && cannotTell)) return;
    const key = JSON.stringify([producerId, what, why]);
    const known = rows.get(key) ?? { row: { producerId, producer: nameOf(producerId), what, why, consumers: [] }, told: new Set() };
    rows.set(key, known);
    const { row, told } = known;
    for (const u of consumers) {
      if (!told.has(u.relationshipId)) row.consumers.push({ id: u.elementId, name: nameOf(u.elementId), relationshipId: u.relationshipId });
      told.add(u.relationshipId);
    }
    const most = Math.max(row.cannotTell ?? 0, cannotTell);
    if (most) row.cannotTell = most;
  };
  /** Tells the users of a contract, each of what it uses. `other`: what it is where the model has no name for it. */
  const tellOf = (impact: ContractImpact, producerId: string, other: string, why: string, isTold: (u: ContractUser, what: string) => boolean, isSilentToo = false): void => {
    const told = impact.users.flatMap((u) =>
      usedBy(u, other)
        .filter((what) => isTold(u, what))
        .map((what) => ({ what, u })),
    );
    const by = groupBy(told, (x) => x.what);
    for (const [what, list] of by) {
      tell(
        producerId,
        what,
        why,
        list.map((x) => x.u),
        impact.cannotTell.length,
      );
    }
    if (!told.length && isSilentToo) tell(producerId, impact.data.join(", ") || other, why, [], impact.cannotTell.length, true);
  };
  /** Whose output it is: of data the writer at the line, else what holds it. */
  const producerOf = (index: ImpactIndex, r: Relationship, impact: ContractImpact): string => {
    const ends = [r.sourceId, r.destinationId].map((id) => index.boxAt(id));
    return impact.producers.find((p) => ends.includes(p)) ?? impact.producers[0] ?? ends[1] ?? r.destinationId;
  };
  const valueOf = (o: { properties?: Record<string, string> | null } | undefined, key: string): string => str(o?.properties?.[key]).trim();

  /** Whether a line says something else about data than it did, or of something else. */
  let dataChanged = false;
  /** For the contracts of a file, on whichever lines of a model they stand: by the contract and who makes what it describes, who uses it and what of it, and the data it is of. */
  const coverageIn = (idx: Index, index: ImpactIndex): ((key: string, producers: readonly string[]) => Coverage[]) => {
    const lines = groupBy(
      [...idx.relationships.values()].flatMap((r) => (r.properties?.[CONTRACT_KEY] ? storedContracts(r).flatMap((ref) => (ref.file === undefined ? [] : [{ r, ref, key: contractKey(ref) }])) : [])),
      (x) => x.key,
    );
    const known = new Map<string, Map<string, Coverage>>();
    return (key, producers) => {
      let by = known.get(key);
      if (!by) {
        known.set(key, (by = new Map()));
        for (const { r, ref } of lines.get(key) ?? []) {
          const impact = index.of(r, ref);
          for (const p of impact.producers) {
            const at: Coverage = by.get(p) ?? { users: new Map(), data: new Set() };
            by.set(p, at);
            for (const name of impact.data) at.data.add(name);
            for (const u of impact.users) {
              const uses = at.users.get(u.relationshipId) ?? new Set();
              at.users.set(u.relationshipId, uses);
              for (const what of usedBy(u, ref.file ?? "")) uses.add(what);
            }
          }
        }
      }
      return producers.flatMap((p) => by.get(p) ?? []);
    };
  };
  const coveredNow = coverageIn(b, wasInFile);
  const coveredBefore = coverageIn(a, was);
  for (const r of a.relationships.values()) {
    const now = b.relationships.get(r.id);
    if (valueOf(r, ACCESS_KEY) !== valueOf(now, ACCESS_KEY) || (valueOf(r, ACCESS_KEY) && (r.sourceId !== now?.sourceId || r.destinationId !== now.destinationId))) dataChanged = true;

    // Contracts.
    if (valueOf(r, CONTRACT_KEY) !== valueOf(now, CONTRACT_KEY)) {
      const [had, has] = [storedContracts(r), storedContracts(now)];
      const keys = new Set(has.map(contractKey));
      const old = new Set(had.map(contractKey));
      for (const ref of had) {
        const key = contractKey(ref);
        if (keys.has(key)) continue;
        const why = has.some((x) => x.kind === ref.kind && !old.has(contractKey(x))) ? "the contract was changed" : "the contract was removed";
        const impact = was.of(r, ref);
        // Another line can say the same of the same service: for whom it does, the contract only went there.
        const still = coveredNow(key, impact.producers);
        const isStill = (u: ContractUser, what: string): boolean => still.some((c) => c.users.get(u.relationshipId)?.has(what));
        const isSame = still.some((c) => impact.data.every((name) => c.data.has(name)));
        tellOf(impact, producerOf(was, r, impact), ref.file ?? "the example data", why, (u, what) => u.relationshipId !== r.id && !isStill(u, what), !isSame);
      }
    }
    if (!now) continue;

    // Endpoints, where the line still leads to the same service.
    const service = is.boxAt(now.destinationId);
    if (valueOf(r, ENDPOINTS_KEY) !== valueOf(now, ENDPOINTS_KEY) && was.boxAt(r.destinationId) === service) {
      const [had, has] = [endpointsOf(r), endpointsOf(now)];
      const missing = (from: Endpoint[], x: Endpoint[]): Endpoint[] => {
        const keys = new Set(from.map(endpointKey));
        return x.filter((e) => !keys.has(endpointKey(e)));
      };
      const [gone, added] = [missing(has, had), missing(had, has)];
      const { sure, maybe } = gone.length ? is.linesTo(service, r.id) : { sure: [], maybe: [] };
      const [only] = gone.length === 1 && added.length === 1 ? added : [];
      for (const e of gone) {
        const named = operationsFor([e]);
        const isUser = (line: Relationship): boolean => is.endpointsOf(line).some((x) => named(x).length);
        const isSilent = (line: Relationship): boolean => !is.endpointsOf(line).length;
        tell(
          service,
          endpointWords(e),
          only ? `the endpoint was changed to ${endpointWords(only)}` : "the endpoint was removed",
          sure.filter(isUser).map((line) => userOf(line, {})),
          sure.filter(isSilent).length + maybe.filter((line) => isSilent(line) || isUser(line)).length,
        );
      }
    }

    // The example and the format of the data.
    for (const [key, what] of [
      [EXAMPLE_KEY, "example data"],
      [FORMAT_KEY, "data format"],
    ] as const) {
      const [x, y] = [valueOf(r, key), valueOf(now, key)];
      if (!x || x === y) continue;
      const impact = is.of(now, { kind: "sample" });
      const how = !y ? "was removed" : key === FORMAT_KEY ? `was changed from ${x} to ${y}` : "was changed";
      tellOf(impact, producerOf(is, now, impact), `the ${what}`, `the ${what} ${how}`, (u) => u.relationshipId !== now.id);
    }
  }

  // Data, by container and name. A line that is drawn anew says the same as the one before it.
  /** Those who read it before and still do, except in one container. */
  const readers = (key: string, not?: string): User[] =>
    (was.items.get(key)?.uses ?? []).flatMap((u) => {
      const stillDoes = accessOf(b.relationships.get(u.line)).some((x) => x.asset === was.items.get(key)?.name && isRead(x));
      return isRead(u) && stillDoes && is.boxAt(u.by) !== not ? [{ relationshipId: u.line, elementId: u.by }] : [];
    });
  if (dataChanged) {
    const writes = (index: ImpactIndex, key: string): Map<string, { ops: string; legacy: boolean }> => {
      const by = groupBy(index.items.get(key)?.uses.filter((u) => /[CUD]/.test(u.ops)) ?? [], (u) => index.boxAt(u.by));
      return new Map([...by].map(([box, uses]) => [box, { ops: [..."CUD"].filter((l) => uses.some((u) => u.ops.includes(l))).join(""), legacy: uses.some((u) => u.legacy) }]));
    };
    for (const [key, item] of was.items) {
      const now = writes(is, key);
      for (const [box, { ops, legacy }] of writes(was, key)) {
        const next = now.get(box)?.ops ?? "";
        // Letters that were chosen for an old write say what was so before.
        if (!isSent({ ops }) || ops === next || (legacy && isSent({ ops: next }))) continue;
        tell(box, item.name, isSent({ ops: next }) ? `${nameOf(box)} ${accessWords(next)} it now (before: ${accessWords(ops)})` : `${nameOf(box)} does not write it any more`, readers(key, box));
      }
    }
  }
  for (const id of a.elements.keys()) {
    if (!b.elements.has(id) || valueOf(a.elements.get(id), DATA_KEY) === valueOf(b.elements.get(id), DATA_KEY)) continue;
    const [had, has] = [dataOf(a, id), dataOf(b, id)];
    const [gone, added] = [had.filter((n) => !has.includes(n)), has.filter((n) => !had.includes(n))];
    for (const name of gone)
      tell(
        id,
        name,
        `it is not in the data of ${nameOf(id)} any more${gone.length === 1 && added.length === 1 ? `, which has "${added[0]}" now` : ""}`,
        readers(inContainer(a, { holderId: id, name })),
      );
  }

  // The files, for the contracts that both versions have, on this line or on another one that is about the same.
  if (code) {
    const marks = new Map<string, readonly StoredMark[]>();
    /** Whether somebody checked something on a line as it is now. */
    const isChecked = (line: string, ref: ContractRef, hash: string): boolean => {
      let known = marks.get(line);
      if (!known) marks.set(line, (known = storedMarks(b.relationships.get(line))));
      return known.some((m) => m.hash === hash && m.kind === ref.kind && m.file === ref.file && m.direction === ref.direction && isSamePlace(ref.kind, m.pointer, ref.pointer));
    };
    files: for (const r of b.relationships.values()) {
      if (!r.properties?.[CONTRACT_KEY]) continue;
      const old = new Set(storedContracts(a.relationships.get(r.id)).map(contractKey));
      for (const ref of storedContracts(r)) {
        if (isOver()) break files;
        if (ref.file === undefined || !isContractKind(ref.kind)) continue;
        const isApi = ref.kind === "openapi";
        const now = is.of(r, ref);
        // One that this line has only now is no news, but for those who had it by another line.
        const before = old.has(contractKey(ref)) ? null : coveredBefore(contractKey(ref), now.producers);
        const hadIt = (u: ContractUser): boolean => !before || before.some((c) => c.users.has(u.relationshipId));
        // An operation whose parameters are called something else is told of once, by the name it has now.
        const told = new Map<string, string[]>();
        const oncePerLine = (u: ContractUser, op: ContractOperation): boolean => {
          const key = `${u.relationshipId} ${pointerKey(ref.kind, op.pointer)}`;
          const known = told.get(key) ?? [];
          if (known.some((pointer) => isSamePlace(ref.kind, pointer, op.pointer))) return false;
          told.set(key, [...known, op.pointer]);
          return true;
        };
        const users: { u: ContractUser; op?: ContractOperation }[] = isApi
          ? [now, wasInFile.of(r, ref)].flatMap((x) => x.users.filter(hadIt).flatMap((u) => u.operations.filter((op) => oncePerLine(u, op)).map((op) => ({ u, op }))))
          : now.users.filter(hadIt).map((u) => ({ u }));
        for (const { u, op } of users) {
          const one: ContractRef = op ? { ...ref, pointer: op.pointer } : ref;
          const [x, y] = [code.before.fingerprint(one), code.after.fingerprint(one)];
          if (isOver()) break files;
          if (x === null || x === y) continue;
          if (y !== null && isChecked(u.relationshipId, one, y)) continue;
          const why = y === null ? `it is not in ${ref.file} any more, or dp cannot read it there` : `${ref.file} says something else about it`;
          for (const what of op ? [endpointWords(op)] : usedBy(u, ref.file)) tell(producerOf(is, r, now), what, why, [u], now.cannotTell.length);
        }
      }
    }
  }

  const list = [...rows.values()].map(({ row }) => row);
  for (const row of list) row.consumers.sort((x, y) => byText(x.name, y.name) || byText(x.relationshipId, y.relationshipId));
  return list.sort((x, y) => byText(x.producer, y.producer) || byText(x.producerId, y.producerId) || byText(x.what, y.what) || byText(x.why, y.why));
}

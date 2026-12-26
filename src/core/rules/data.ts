/**
 * The rules about who writes and who reads data (Wave 8). Read from the data letters on the lines (`dp.data.access`), as the Data
 * access page has them (`accessCheck` in src/shared/dataAccess.ts); a shared database also from the lines that have none.
 */

import { inGroup, notRun, resting, restingOnAll, withIndex, type Check, type FindingKey, type Found, type NotRun, type ProducerResult, type RestsOn } from "../findings.js";
import { DATA_KEY, getJson, type Index } from "../modelEdits.js";
import { isObj } from "../util.js";
import type { RuleId } from "../../shared/rules.js";
import {
  boxOf,
  containerOf,
  countBoxes,
  dataInOrder,
  firstNames,
  groupBy,
  isInside,
  isLinked,
  isWholeSystem,
  isWrite,
  Letters,
  limitOf,
  LISTED,
  listed,
  modelOrder,
  nameIn,
  namesDatabase,
  namesOf,
  oneLine,
  peopleInSight,
  plural,
  remembered,
  restingAround,
  restingOnLetters,
  symbolOf,
  withSymbol,
  type AccessFacts,
  type RuleContext,
} from "./context.js";

/**
 * The whole systems of `systems` that none of `boxes` is in, nor the holder of the data: each stands for one more container, and
 * nobody can tell which. One that has a container among the boxes only says again what that one's lines say.
 */
function besides(idx: Index, systems: Iterable<string>, boxes: Iterable<string>, holder: string): string[] {
  const known = new Set([holder, ...boxes].flatMap((id) => idx.ancestors(id)));
  return [...systems].filter((id) => !known.has(id));
}

/** What a rule about data letters says of a model that has none. `at`: the holders of data that the letters could tell it something about. */
function noLetters(rule: RuleId, at: readonly string[], who: string, restsOn: RestsOn): ProducerResult {
  const reason = `dp finds no data letters on the lines of the model, so it does not know who ${who} in it. Choose them in the Data access section of a line.`;
  return { rules: [rule], found: [], notRun: at.length ? [{ rules: [rule], reason, restsOn }] : [] };
}

/** The elements that hold data that `counts`. */
const holdersOf = (idx: Index, counts: (asset: Record<string, unknown>) => boolean): string[] =>
  [...idx.elements].flatMap(([id, el]) => (getJson<unknown>(el, DATA_KEY).some((x) => isObj(x) && counts(x)) ? [id] : []));

/** Who has lines without letters to a holder of data: how many, and whether one is among them. */
interface Silent {
  boxes: { count: number; has: (id: string) => boolean };
  /** The whole systems that none of `boxes` is in, nor the holder: each stands for one more container. */
  systems: { count: number; has: (id: string) => boolean };
}

/** Who has such a line to one place. `tops`: the systems that its boxes and the holder are in, none of which is in `systems`. */
interface SilentPart {
  boxes: Set<string>;
  systems: Set<string>;
  tops: Set<string>;
}

/**
 * The boxes with a line to a holder of data that has no letters, per holder: nobody can tell what they do with its data. For a container
 * a line to one of its components is one too, and for a component a line to its container. A line out of the holder brings data to
 * somebody, so it hides no writer, and what the container of the holder does itself is its own.
 *
 * What a component has from its container is kept once and never copied: a container can have many lines and many components with data.
 */
function silentAt(idx: Index, facts: AccessFacts | null): (holder: string) => Silent {
  /** By the end of the line, as it is drawn. */
  const at = new Map<string, Set<string>>();
  const lettered = new Set(facts?.entries.map((e) => e.relationshipId));
  for (const r of idx.relationships.values()) {
    if (lettered.has(r.id) || !idx.elements.has(r.sourceId)) continue;
    const who = boxOf(idx, r.sourceId) ?? (isWholeSystem(idx, r.sourceId) ? r.sourceId : null);
    if (who === null) continue;
    const list = at.get(r.destinationId);
    if (list) list.add(who);
    else at.set(r.destinationId, new Set([who]));
  }
  const partOf = (holder: string, ends: readonly string[]): SilentPart => {
    const part: SilentPart = { boxes: new Set(), systems: new Set(), tops: new Set([idx.top(holder)]) };
    const container = containerOf(idx, holder);
    for (const id of ends.flatMap((end) => [...(at.get(end) ?? [])])) {
      if (id === holder || id === container) continue;
      if (isWholeSystem(idx, id)) part.systems.add(id);
      else {
        part.boxes.add(id);
        part.tops.add(idx.top(id));
      }
    }
    for (const id of part.tops) part.systems.delete(id);
    return part;
  };
  const atContainer = remembered((container) => partOf(container, [container]));
  const none: SilentPart = { boxes: new Set(), systems: new Set(), tops: new Set() };
  return remembered((holder) => {
    const container = containerOf(idx, holder);
    const own = partOf(holder, container === holder ? [holder, ...idx.childrenOf(holder)] : [holder]);
    const shared = container === null || container === holder ? none : atContainer(container);
    const boxes = [...own.boxes].filter((id) => !shared.boxes.has(id)).length;
    const systems = [...own.systems].filter((id) => !shared.systems.has(id) && !shared.tops.has(id)).length;
    const said = [...own.tops].filter((id) => shared.systems.has(id)).length;
    return {
      boxes: { count: shared.boxes.size + boxes, has: (id) => own.boxes.has(id) || shared.boxes.has(id) },
      systems: { count: shared.systems.size - said + systems, has: (id) => (own.systems.has(id) || shared.systems.has(id)) && !own.tops.has(id) && !shared.tops.has(id) },
    };
  });
}

/** The holders, and the containers they are in: a line to the container may be one to what is in it. */
const withContainers = (idx: Index, holders: Iterable<string>): string[] => [...holders].flatMap((id) => [id, containerOf(idx, id) ?? id]);

/** How many containers may write, with those that do not say: `by` do, and `more` are whole systems that do, besides `by`. Never looks at all who do not say, who can be many for each of many pieces of data. */
function mostWriters(idx: Index, quiet: Silent, by: Iterable<string>, more: readonly string[]): number {
  const writers = [...by];
  const inside = new Set(writers.map((id) => idx.top(id)));
  const boxes = quiet.boxes.count + writers.filter((id) => !quiet.boxes.has(id)).length;
  const known = [...inside].filter((id) => quiet.systems.has(id)).length;
  return boxes + quiet.systems.count - known + more.filter((id) => !quiet.systems.has(id)).length;
}

// ------------------------------------------------------------------ several writers

const writersLine = oneLine((n) => `${plural(n, "piece of data is", "pieces of data are")} written by several containers`);

/** The symbols of what only stores data. What works with its data (a service, a job) owns it: others ask it, and it keeps the rules. */
const STORES: ReadonlySet<string> = new Set(["database", "cache", "storage", "document"]);
/** The symbols that do not say which of the two it is. */
const UNCLEAR: ReadonlySet<string> = new Set(["", "cloud"]);

/** Whether what holds the data only stores it, by its symbol or, for a component, the one of its container; null when that does not say. */
function onlyStores(idx: Index, holder: string): boolean | null {
  const container = containerOf(idx, holder);
  const symbol = symbolOf(idx, holder) || (container === null ? "" : symbolOf(idx, container));
  if (STORES.has(symbol)) return true;
  // A person, and a software system that is not drawn as a store, work with their data.
  return UNCLEAR.has(symbol) && container !== null ? null : false;
}

/**
 * Data in a store that `from` or more containers write. That is a fact about this model whoever holds the data, so it is found for data
 * of an external holder or a linked catalog copy, and for data that neither end of a line lists, too. With fewer writers the data of the
 * first two is skipped, as `data/nobody-creates` does: the others may be outside this model. Events do not change each other, so a
 * topic may have several writers.
 */
function severalWriters(idx: Index, facts: AccessFacts | null, from: number): ProducerResult {
  const rule = "data/several-writers";
  if (!facts) {
    const silentOf = silentAt(idx, facts);
    const mayHaveSeveral = (id: string): boolean => onlyStores(idx, id) !== false && mostWriters(idx, silentOf(id), [], []) >= from;
    // One is enough to say so: a model can have many.
    const first = holdersOf(idx, (x) => x.kind !== "topic").find(mayHaveSeveral);
    const at = first === undefined ? [] : [first];
    return noLetters(rule, at, "writes the data", restingAround(idx, withContainers(idx, at)));
  }
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const unsure: { text: string; at: string }[] = [];
  /** Data that lines without letters may write as well. */
  const silent: { text: string; at: string }[] = [];
  const silentOf = silentAt(idx, facts);
  /** Holders with several writers of which nobody can tell whether they only store the data. */
  const unclear = new Set<string>();
  const inOrder = modelOrder(idx);
  const writes = groupBy(facts.entries, (e) => (isWrite(e) ? e.columnKey : null));
  for (const c of dataInOrder(idx, facts)) {
    const stores = c.kind === "topic" ? false : onlyStores(idx, c.holderId);
    if (stores === false) continue;
    const by = new Map<string, Letters>();
    const systems = new Set<string>();
    const store = containerOf(idx, c.holderId);
    for (const e of writes.get(c.key) ?? []) {
      const box = boxOf(idx, e.actingId);
      if (box !== null && box === store) continue; // a part of the store itself, such as a stored procedure
      if (box === null) {
        if (isWholeSystem(idx, e.actingId)) systems.add(e.actingId);
        continue;
      }
      const letters = by.get(box) ?? new Letters();
      by.set(box, letters);
      letters.add(e);
    }
    const key: FindingKey = { rule, target: { type: "element", id: c.holderId }, facts: [c.asset] };
    const whole = besides(idx, systems, by.keys(), c.holderId);
    const known = by.size + whole.length;
    const about = { text: `"${c.asset}" of "${c.holderName}"`, at: c.holderId };
    if (stores === null) {
      if (known < from) {
        if (mostWriters(idx, silentOf(c.holderId), by.keys(), whole) >= from) {
          skipped.push(key);
          silent.push(about);
        }
        continue;
      }
      skipped.push(key);
      unclear.add(c.holderId);
      continue;
    }
    if (by.size < from) {
      if (mostWriters(idx, silentOf(c.holderId), by.keys(), whole) >= from) {
        skipped.push(key);
        (known >= from ? unsure : silent).push(about);
      } else if (by.size && (c.holderExternal || isLinked(idx, c.holderId))) skipped.push(key);
      continue;
    }
    const writers = inOrder([...by.keys()]);
    found.push({
      ...key,
      title: `${countBoxes(idx, writers)} write "${c.asset}" of "${c.holderName}"`,
      detail: `Who writes: ${namesOf(idx, writers)}. Counted by the letters C, U and D on the lines; a component counts for its container. Let one of them own the data and the others ask that one, or acknowledge this and say why they cannot get in each other's way.`,
      evidence: listed(writers.map((element) => ({ element, fact: by.get(element)?.words() }))),
      involved: writers,
      // Which letters a container has can come from a line of one of its components.
      restsOn: resting((writes.get(c.key) ?? []).map((e) => e.relationshipId)),
      line: inGroup(writersLine, `"${c.asset}" of ${c.holderName}`),
    });
  }
  const open: NotRun[] = [];
  const noneSeen = restingOnLetters(facts);
  const says = (reason: string, holders: Iterable<string>): void => {
    const around = restingAround(idx, withContainers(idx, holders));
    open.push({ rules: [rule], reason, restsOn: (hides) => noneSeen(hides) || around(hides) });
  };
  const at = (list: readonly { at: string }[]): string[] => list.map((x) => x.at);
  const texts = (list: readonly { text: string }[]): string => firstNames(list.map((x) => x.text));
  if (unsure.length)
    says(
      `${plural(unsure.length, "piece of data is", "pieces of data are")} written over a line of a whole software system, and the model does not say by which of its containers, so dp cannot tell whether several write ${unsure.length === 1 ? "it" : "them"}: ${texts(unsure)}. Draw the line at the container.`,
      at(unsure),
    );
  if (silent.length)
    says(
      `Lines without data letters go to what holds ${plural(silent.length, "piece")} of data, so dp cannot tell whether several containers write ${silent.length === 1 ? "it" : "them"}: ${texts(silent)}. Choose the letters on those lines.`,
      at(silent),
    );
  if (unclear.size)
    says(
      `Several containers write data of ${namesOf(idx, [...unclear])}, and ${unclear.size === 1 ? "its symbol does" : "their symbols do"} not say whether ${unclear.size === 1 ? "it" : "they"} only ${unclear.size === 1 ? "stores" : "store"} the data or ${unclear.size === 1 ? "works" : "work"} with it. Choose a symbol such as Database or Service.`,
      unclear,
    );
  return { rules: [rule], found, skipped, notRun: open };
}

// ------------------------------------------------------------------ a shared database

const sharedLine = oneLine((n) => `${plural(n, "database has", "databases have")} several containers that write to ${n === 1 ? "it" : "them"} or do not say`);

/** What the lines between one container and a database say. */
interface Use {
  /** What it does with the data of the database, when it writes. */
  writes: Letters | null;
  /** Whether it has a line to the database that has no letters. */
  unsaid: boolean;
}

/**
 * A database that `from` or more containers write to, or have a line without letters to. A line without letters out of the database
 * brings something to the other end, so it is none of these. Told by its symbol; a container without one
 * whose technology is a database is not judged. A component's line counts for its container, at both ends: a line to a part of a
 * database is one to the database, unless that part has the symbol itself (a schema of its own).
 */
function sharedDatabase(idx: Index, facts: AccessFacts | null, from: number): ProducerResult {
  const rule = "data/shared-database";
  const entriesOf = groupBy(facts?.entries ?? [], (e) => e.relationshipId);
  /** Per database, what each container and each whole system does with it. */
  const uses = new Map<string, { boxes: Map<string, Use>; systems: Map<string, Use> }>();
  /** Whether a container is a database by its technology only. */
  const byTechnology = remembered((container) => !symbolOf(idx, container) && namesDatabase(idx, container));
  const databaseAt = (id: string): string | null => {
    const known = withSymbol(idx, id, "database");
    const container = containerOf(idx, id);
    if (known !== null || container === null || symbolOf(idx, id)) return known;
    return byTechnology(container) ? container : null;
  };
  for (const r of idx.relationships.values()) {
    for (const [end, other] of [
      [r.sourceId, r.destinationId],
      [r.destinationId, r.sourceId],
    ] as const) {
      const db = databaseAt(end);
      if (db === null || other === db || isInside(idx, other, db)) continue;
      const entries = entriesOf.get(r.id) ?? [];
      if (!entries.length && end === r.sourceId) continue;
      const box = boxOf(idx, other);
      if (box === null && !isWholeSystem(idx, other)) continue;
      const of = uses.get(db) ?? { boxes: new Map<string, Use>(), systems: new Map<string, Use>() };
      uses.set(db, of);
      const list = box === null ? of.systems : of.boxes;
      const use = list.get(box ?? other) ?? { writes: null, unsaid: false };
      list.set(box ?? other, use);
      if (!entries.length) use.unsaid = true;
      for (const e of entries) {
        // The letters of the database itself, on data that the other end holds, are no write to the database.
        if (e.actingId === other && isWrite(e)) (use.writes ??= new Letters()).add(e);
      }
    }
  }

  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const unsure: string[] = [];
  /** Those that only their technology calls a database. */
  const unclear: string[] = [];
  /** The name of a database: one that a file edited by hand left without says its ID. */
  const named = (list: readonly string[]): string => firstNames(list.map((id) => nameIn(idx, id)));
  const inOrder = modelOrder(idx);
  /** Those that write or do not say. */
  const counted = (list: ReadonlyMap<string, Use>): string[] => [...list].flatMap(([id, u]) => (u.writes || u.unsaid ? [id] : []));
  for (const db of inOrder([...uses.keys()])) {
    const { boxes, systems } = uses.get(db)!; // `db` is one of its keys
    const users = inOrder(counted(boxes));
    const name = nameIn(idx, db);
    const key: FindingKey = { rule, target: { type: "element", id: db }, facts: [] };
    const whole = besides(idx, counted(systems), users, db);
    if (idx.kindOf(db) === "container" && byTechnology(db)) {
      if (users.length + whole.length >= from) {
        skipped.push(key);
        unclear.push(db);
      }
      continue;
    }
    if (users.length < from) {
      if (users.length + whole.length >= from) {
        skipped.push(key);
        unsure.push(db);
      }
      continue;
    }
    const silent = users.filter((id) => !boxes.get(id)?.writes).length;
    const writers = users.length - silent;
    const readers = boxes.size - users.length;
    const what = !silent
      ? `write to the database "${name}"`
      : writers
        ? `write to the database "${name}" or do not say whether they do`
        : `have a line to the database "${name}" that does not say what they do`;
    const say = [
      `Which ones: ${namesOf(idx, users)}.`,
      silent && writers ? `${writers} of them ${writers === 1 ? "writes" : "write"}, and ${silent} ${silent === 1 ? "has" : "have"} a line to it without data letters.` : "",
      readers ? `${readers} more only ${readers === 1 ? "reads and is" : "read and are"} not counted.` : "",
      "Give the data to one of them and let the others ask it.",
      silent ? "Where one only reads, choose the letter R on its line." : "",
    ];
    found.push({
      ...key,
      title: `${countBoxes(idx, users)} ${what}`,
      detail: say.filter(Boolean).join(" "),
      evidence: listed(users.map((element) => ({ element, fact: boxes.get(element)?.writes?.words("data in it") ?? "has a line to it without data letters" }))),
      involved: users,
      // It counts those that only read, and the lines at a part of the database too.
      restsOn: restingAround(idx, [db]),
      line: inGroup(sharedLine, name),
    });
  }
  const open: NotRun[] = [];
  if (unsure.length)
    open.push({
      rules: [rule],
      reason: `${plural(unsure.length, "database has", "databases have")} a line at a whole software system, and the model does not say at which of its containers, so dp cannot tell whether several share ${unsure.length === 1 ? "it" : "them"}: ${named(unsure)}. Draw the line at the container.`,
      restsOn: restingAround(idx, unsure),
    });
  if (unclear.length)
    open.push({
      rules: [rule],
      reason: `Several containers use ${named(unclear)}, which ${unclear.length === 1 ? "has" : "have"} the technology of a database but no symbol, so dp cannot tell whether they share a database there. Choose the symbol Database, or the one that fits.`,
      restsOn: restingAround(idx, unclear),
    });
  return { rules: [rule], found, skipped, notRun: open };
}

// ------------------------------------------------------------------ who can read sensitive data

const readersLine = oneLine((n) => `People can read ${plural(n, "piece")} of sensitive data`);

/** Who can read each piece of sensitive data, as `data/sensitive-delete` (findingChecks.ts) has it for deleting: from the same walks of the people. */
function sensitiveReaders(idx: Index, facts: AccessFacts | null): ProducerResult {
  const rule = "data/sensitive-readers";
  const people = [...idx.elements.keys()].filter((id) => idx.kindOf(id) === "person");
  const hasPeople = people.length > 0;
  const noneSeen = restingOnAll(people);
  if (!facts) {
    const holders = hasPeople ? holdersOf(idx, (x) => !!x.sensitive) : [];
    const allHidden = restingOnAll(holders);
    return noLetters(rule, holders, "can read the sensitive data", (hides) => noneSeen(hides) || allHidden(hides));
  }
  if (facts.readsSkipped) {
    const { people, elements, lines } = facts.readsSkipped;
    const n = (x: number): string => x.toLocaleString("en-US");
    const reason = `The model is too large to check who can read sensitive data (${n(people)} people, ${n(elements)} elements and ${n(lines)} lines). The Data access page still shows every letter.`;
    return notRun([rule], reason, resting(idx.elements.keys()));
  }
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const reads = new Map(facts.reads.map((r) => [r.columnKey, r]));
  const inSight = peopleInSight(idx, "reads");
  /** What has a line to something else that has no letters, whichever way the line goes: somebody may read what it holds over that line. `inside`: one at a component of the container. */
  const quiet = { itself: new Set<string>(), inside: new Set<string>() };
  const lettered = new Set(facts.entries.map((e) => e.relationshipId));
  for (const r of idx.relationships.values()) {
    if (lettered.has(r.id)) continue;
    for (const [end, other] of [
      [r.sourceId, r.destinationId],
      [r.destinationId, r.sourceId],
    ] as const) {
      if (!hasPeople || !idx.elements.has(other)) continue;
      if (!isInside(idx, other, end)) quiet.itself.add(end);
      const container = containerOf(idx, end);
      if (container !== null && container !== other && !isInside(idx, other, container)) quiet.inside.add(container);
    }
  }
  const isQuiet = (holder: string): boolean => quiet.itself.has(holder) || quiet.inside.has(holder) || quiet.itself.has(containerOf(idx, holder) ?? holder);
  const silent = new Set<string>();
  for (const c of dataInOrder(idx, facts)) {
    if (c.sensitive && isQuiet(c.holderId)) silent.add(c.holderId);
    const key: FindingKey = { rule, target: { type: "element", id: c.holderId }, facts: [c.asset] };
    // Whether it is sensitive is in the catalog, which is not looked at here.
    if (c.group === "shared-unavailable") skipped.push(key);
    const r = reads.get(c.key);
    if (!r) continue;
    // Every name in the text needs its row of evidence, so a person whose way does not fit in the rows is counted, not named.
    const rows = new Map<string, string>();
    const who: string[] = [];
    for (const x of r.people) {
      const others = x.example.through.filter((id) => !rows.has(id));
      if (who.length && rows.size + (rows.has(x.id) ? 0 : 1) + new Set(others).size > LISTED) break;
      rows.set(x.id, x.own ? "can read it, on their own line" : "can read it, through what they can reach");
      for (const id of others) rows.set(id, "on the way there");
      who.push(`${x.name} (${x.own ? "on their own line" : `can reach, through ${x.example.through.map((id) => nameIn(idx, id)).join(" → ")}`})`);
    }
    const more = r.count - who.length;
    found.push({
      ...key,
      title: `${plural(r.count, "person", "people")} can read the sensitive data "${c.asset}" of "${c.holderName}"`,
      detail: `Who can: ${who.join("; ")}${more ? `; and ${more} more` : ""}. Ask of each whether they need it: if they do, acknowledge this and say why; if not, change the letters on the lines.`,
      evidence: [...[...rows].map(([element, fact]) => ({ element, fact })), ...(more ? [{ fact: `and ${plural(more, "more person", "more people")}` }] : [])],
      involved: r.people.flatMap((x) => [x.id, ...x.example.through]),
      // The people it only counts, as in findingChecks.ts.
      restsOn: (hides) => r.count > r.people.length && inSight(hides).get(c.key) !== r.count,
      line: inGroup(readersLine, `"${c.asset}" of ${c.holderName}`),
    });
  }
  const open: NotRun[] = [];
  const noLetterSeen = restingOnLetters(facts);
  const aroundSilent = restingAround(idx, withContainers(idx, silent));
  if (silent.size)
    open.push({
      rules: [rule],
      reason: `${plural(silent.size, "box holds", "boxes hold")} sensitive data at the end of lines without data letters, so dp does not know who can read it over those: ${namesOf(idx, [...silent])}. Choose the letters on those lines.`,
      restsOn: (hides) => noneSeen(hides) || noLetterSeen(hides) || aroundSilent(hides),
    });
  const sensitive = facts.columns.filter((c) => c.sensitive).map((c) => c.holderId);
  const stopped = sensitive.length ? peopleAtSystems(idx) : [];
  const [noDataSeen, aroundStopped] = [restingOnAll(sensitive), restingAround(idx, stopped)];
  if (stopped.length)
    open.push({
      rules: [rule],
      reason: `${plural(stopped.length, "person has", "people have")} a line to a whole software system and to none of its containers, so dp does not see what ${stopped.length === 1 ? "that person" : "they"} can reach inside it: ${namesOf(idx, stopped)}. Draw the line to the container.`,
      // It is said only where there is sensitive data.
      restsOn: (hides) => noDataSeen(hides) || noLetterSeen(hides) || aroundStopped(hides),
    });
  return { rules: [rule], found, skipped, notRun: open };
}

/** The people with a line to a whole software system and to nothing inside it: their way ends there (MOD-17). */
function peopleAtSystems(idx: Index): string[] {
  const [whole, inside] = [new Map<string, Set<string>>(), new Map<string, Set<string>>()];
  for (const { sourceId: who, destinationId: to } of idx.relationships.values()) {
    if (!idx.elements.has(who) || !idx.elements.has(to) || idx.kindOf(who) !== "person") continue;
    const stops = isWholeSystem(idx, to);
    if (!stops && containerOf(idx, to) === null) continue;
    const of = stops ? whole : inside;
    of.set(who, (of.get(who) ?? new Set()).add(idx.top(to)));
  }
  return modelOrder(idx)([...whole].flatMap(([who, systems]) => ([...systems].some((s) => !inside.get(who)?.has(s)) ? [who] : [])));
}

export function dataChecks(ctx: RuleContext): Check[] {
  return [
    withIndex(ctx.index, ["data/several-writers"], (idx) => severalWriters(idx, ctx.access(), limitOf(ctx, "data/several-writers", "from"))),
    withIndex(ctx.index, ["data/shared-database"], (idx) => sharedDatabase(idx, ctx.access(), limitOf(ctx, "data/shared-database", "from"))),
    withIndex(ctx.index, ["data/sensitive-readers"], (idx) => sensitiveReaders(idx, ctx.access())),
  ];
}

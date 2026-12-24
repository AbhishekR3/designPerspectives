/**
 * The rules about who writes and who reads data (Wave 8). Read from the data letters on the lines (`dp.data.access`), as the Data
 * access page has them (`accessCheck` in src/shared/dataAccess.ts); a shared database also from the lines that have none.
 */

import { inGroup, withIndex, type Check, type FindingKey, type Found, type ProducerResult } from "../findings.js";
import type { Index } from "../modelEdits.js";
import {
  boxOf,
  containerOf,
  countBoxes,
  dataInOrder,
  firstNames,
  groupBy,
  isInside,
  isWholeSystem,
  isWrite,
  Letters,
  limitOf,
  LISTED,
  listed,
  modelOrder,
  namesDatabase,
  namesOf,
  oneLine,
  plural,
  symbolOf,
  withSymbol,
  type AccessFacts,
  type RuleContext,
} from "./context.js";

const nameIn = (idx: Index, id: string): string => idx.elements.get(id)?.name ?? id;

/**
 * The whole systems of `systems` that none of `boxes` is in, nor the holder of the data: each stands for one more container, and
 * nobody can tell which. One that has a container among the boxes only says again what that one's lines say.
 */
function besides(idx: Index, systems: Iterable<string>, boxes: Iterable<string>, holder: string): string[] {
  const known = new Set([holder, ...boxes].flatMap((id) => idx.ancestors(id)));
  return [...systems].filter((id) => !known.has(id));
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
  if (!facts) return { rules: [rule], found: [] };
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const unsure: string[] = [];
  /** Holders with several writers of which nobody can tell whether they only store the data. */
  const unclear = new Set<string>();
  const inOrder = modelOrder(idx);
  const writes = groupBy(facts.entries, (e) => (isWrite(e) ? e.columnKey : null));
  for (const c of dataInOrder(idx, facts)) {
    const stores = c.kind === "topic" ? false : onlyStores(idx, c.holderId);
    if (stores === false) continue;
    const by = new Map<string, Letters>();
    const systems = new Set<string>();
    for (const e of writes.get(c.key) ?? []) {
      const box = boxOf(idx, e.actingId);
      if (box === null) {
        if (isWholeSystem(idx, e.actingId)) systems.add(e.actingId);
        continue;
      }
      const letters = by.get(box) ?? new Letters();
      by.set(box, letters);
      letters.add(e);
    }
    const key: FindingKey = { rule, target: { type: "element", id: c.holderId }, facts: [c.asset] };
    const enough = by.size >= from;
    const maybe = by.size + besides(idx, systems, by.keys(), c.holderId).length >= from;
    if (stores === null) {
      if (!maybe) continue;
      skipped.push(key);
      unclear.add(c.holderId);
      continue;
    }
    if (!enough) {
      if (maybe) {
        skipped.push(key);
        unsure.push(`"${c.asset}" of "${c.holderName}"`);
      } else if (by.size && (c.holderExternal || c.holderLinked)) skipped.push(key);
      continue;
    }
    const writers = inOrder([...by.keys()]);
    found.push({
      ...key,
      title: `${countBoxes(idx, writers)} write "${c.asset}" of "${c.holderName}"`,
      detail: `Who writes: ${namesOf(idx, writers)}. Counted by the letters C, U and D on the lines; a component counts for its container. Let one of them own the data and the others ask that one, or acknowledge this and say why they cannot get in each other's way.`,
      evidence: listed(writers.map((element) => ({ element, fact: by.get(element)?.words() }))),
      line: inGroup(writersLine, `"${c.asset}" of ${c.holderName}`),
    });
  }
  const reasons: string[] = [];
  if (unsure.length)
    reasons.push(
      `${plural(unsure.length, "piece of data is", "pieces of data are")} written over a line of a whole software system, and the model does not say by which of its containers, so dp cannot tell whether several write ${unsure.length === 1 ? "it" : "them"}: ${firstNames(unsure)}. Draw the line at the container.`,
    );
  if (unclear.size)
    reasons.push(
      `Several containers write data of ${namesOf(idx, [...unclear])}, and ${unclear.size === 1 ? "its symbol does" : "their symbols do"} not say whether ${unclear.size === 1 ? "it" : "they"} only ${unclear.size === 1 ? "stores" : "store"} the data or ${unclear.size === 1 ? "works" : "work"} with it. Choose a symbol such as Database or Service.`,
    );
  return { rules: [rule], found, skipped, notRun: reasons.map((reason) => ({ rules: [rule], reason })) };
}

// ------------------------------------------------------------------ a shared database

const sharedLine = oneLine((n) => `${plural(n, "database has", "databases have")} several containers that write to ${n === 1 ? "it" : "them"} or do not say`);

/** What the lines between one container and a database say. */
interface Use {
  /** What it does with the data of the database, when it writes. */
  writes: Letters | null;
  /** Whether any line between the two has a letter, whoever it is about. */
  says: boolean;
}

/**
 * A database that `from` or more containers write to, or have only lines without letters to. Told by its symbol; a container without one
 * whose technology is a database is not judged. A component's line counts for its container, at both ends: a line to a part of a
 * database is one to the database, unless that part has the symbol itself (a schema of its own).
 */
function sharedDatabase(idx: Index, facts: AccessFacts | null, from: number): ProducerResult {
  const rule = "data/shared-database";
  const entriesOf = groupBy(facts?.entries ?? [], (e) => e.relationshipId);
  /** Per database, what each container and each whole system does with it. */
  const uses = new Map<string, { boxes: Map<string, Use>; systems: Map<string, Use> }>();
  /** The containers that are a database by their technology only. */
  const byTechnology = new Map<string, boolean>();
  const databaseAt = (id: string): string | null => {
    const known = withSymbol(idx, id, "database");
    const container = containerOf(idx, id);
    if (known !== null || container === null || symbolOf(idx, id) || symbolOf(idx, container)) return known;
    let may = byTechnology.get(container);
    if (may === undefined) byTechnology.set(container, (may = namesDatabase(idx, container)));
    return may ? container : null;
  };
  for (const r of idx.relationships.values()) {
    for (const [end, other] of [
      [r.sourceId, r.destinationId],
      [r.destinationId, r.sourceId],
    ] as const) {
      const db = databaseAt(end);
      if (db === null || other === db || isInside(idx, other, db)) continue;
      const box = boxOf(idx, other);
      if (box === null && !isWholeSystem(idx, other)) continue;
      const of = uses.get(db) ?? { boxes: new Map<string, Use>(), systems: new Map<string, Use>() };
      uses.set(db, of);
      const list = box === null ? of.systems : of.boxes;
      const use = list.get(box ?? other) ?? { writes: null, says: false };
      list.set(box ?? other, use);
      for (const e of entriesOf.get(r.id) ?? []) {
        use.says = true;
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
  const inOrder = modelOrder(idx);
  /** Those that write or do not say. */
  const counted = (list: ReadonlyMap<string, Use>): string[] => [...list].flatMap(([id, u]) => (u.writes || !u.says ? [id] : []));
  for (const db of inOrder([...uses.keys()])) {
    const { boxes, systems } = uses.get(db)!; // `db` is one of its keys
    const users = inOrder(counted(boxes));
    const name = nameIn(idx, db);
    const key: FindingKey = { rule, target: { type: "element", id: db }, facts: [] };
    const whole = besides(idx, counted(systems), boxes.keys(), db);
    if (byTechnology.get(db)) {
      if (users.length + whole.length >= from) {
        skipped.push(key);
        unclear.push(name);
      }
      continue;
    }
    if (users.length < from) {
      if (users.length + whole.length >= from) {
        skipped.push(key);
        unsure.push(name);
      }
      continue;
    }
    const silent = users.filter((id) => !boxes.get(id)?.says).length;
    const writers = users.length - silent;
    const readers = boxes.size - users.length;
    const what = !silent
      ? `write to the database "${name}"`
      : writers
        ? `write to the database "${name}" or do not say whether they do`
        : `have a line to the database "${name}" that does not say what they do`;
    const say = [
      `Which ones: ${namesOf(idx, users)}.`,
      silent && writers ? `${writers} of them ${writers === 1 ? "writes" : "write"}, and ${silent} ${silent === 1 ? "has" : "have"} no data letters on the line.` : "",
      readers ? `${readers} more only ${readers === 1 ? "reads and is" : "read and are"} not counted.` : "",
      "Give the data to one of them and let the others ask it.",
      silent ? "Where one only reads, choose the letter R on its line." : "",
    ];
    found.push({
      ...key,
      title: `${countBoxes(idx, users)} ${what}`,
      detail: say.filter(Boolean).join(" "),
      evidence: listed(users.map((element) => ({ element, fact: boxes.get(element)?.writes?.words("data in it") ?? "has a line to it that does not say what it does" }))),
      line: inGroup(sharedLine, name),
    });
  }
  const reasons: string[] = [];
  if (unsure.length)
    reasons.push(
      `${plural(unsure.length, "database has", "databases have")} a line at a whole software system, and the model does not say at which of its containers, so dp cannot tell whether several share ${unsure.length === 1 ? "it" : "them"}: ${firstNames(unsure)}. Draw the line at the container.`,
    );
  if (unclear.length)
    reasons.push(
      `Several containers use ${firstNames(unclear)}, which ${unclear.length === 1 ? "has" : "have"} the technology of a database but no symbol, so dp cannot tell whether they share a database there. Choose the symbol Database, or the one that fits.`,
    );
  return { rules: [rule], found, skipped, notRun: reasons.map((reason) => ({ rules: [rule], reason })) };
}

// ------------------------------------------------------------------ who can read sensitive data

const readersLine = oneLine((n) => `People can read ${plural(n, "piece")} of sensitive data`);

/** Who can read each piece of sensitive data, as `data/sensitive-delete` (findingChecks.ts) has it for deleting: from the same walks of the people. */
function sensitiveReaders(idx: Index, facts: AccessFacts | null): ProducerResult {
  const rule = "data/sensitive-readers";
  if (!facts) return { rules: [rule], found: [] };
  if (facts.readsSkipped) {
    const { people, elements, lines } = facts.readsSkipped;
    const n = (x: number): string => x.toLocaleString("en-US");
    const reason = `The model is too large to check who can read sensitive data (${n(people)} people, ${n(elements)} elements and ${n(lines)} lines). The Data access page still shows every letter.`;
    return { rules: [rule], found: [], notRun: [{ rules: [rule], reason }] };
  }
  const found: Found[] = [];
  const skipped: FindingKey[] = [];
  const reads = new Map(facts.reads.map((r) => [r.columnKey, r]));
  for (const c of dataInOrder(idx, facts)) {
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
      line: inGroup(readersLine, `"${c.asset}" of ${c.holderName}`),
    });
  }
  return { rules: [rule], found, skipped };
}

export function dataChecks(ctx: RuleContext): Check[] {
  return [
    withIndex(ctx.index, ["data/several-writers"], (idx) => severalWriters(idx, ctx.access(), limitOf(ctx, "data/several-writers", "from"))),
    withIndex(ctx.index, ["data/shared-database"], (idx) => sharedDatabase(idx, ctx.access(), limitOf(ctx, "data/shared-database", "from"))),
    withIndex(ctx.index, ["data/sensitive-readers"], (idx) => sensitiveReaders(idx, ctx.access())),
  ];
}

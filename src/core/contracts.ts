/**
 * The contracts of one version of a model (Wave 13): for each contract, everybody who uses what it describes and what it is to them
 * now, held against what was marked as checked. The one engine: the findings (contractFindings.ts), `GET /api/contracts`, `dp contracts`
 * and a mark all go by what `contractsOf` finds. Who uses a contract is impact.ts, what a text says contractShape.ts, which files dp
 * may read contractReader.ts, and what is stored contractData.ts.
 *
 * - **An item** is one operation, message or schema as one consumer's relationship sees it. Its ID is that of what it is of
 *   (`contractId`), so it is the same on every run and in every version; on one relationship an ID stands for one thing.
 * - **What it was** is the mark of the same thing. Where there is none, one of the same place in a file that was moved stands in, so a
 *   break made together with the move is still found (`Engine.movesOn` says when a file counts as moved). An operation is the same
 *   whatever the parameters of its path are called.
 * - **An operation that is gone** is known from a mark: the endpoints of the relationship still name it, and neither the file nor another
 *   one of its contracts has it any more. Without a mark an endpoint that names nothing in the file is a mistake on the contract's own relationship, and nothing on
 *   another one, whose endpoint can be of another file.
 * - A mark that was made from another form of the fingerprint (another version of dp) says that somebody checked it, and not what it was.
 *
 * Marks are read from the whole model, with what a person may not see beside it (`hides`): the model they see has no mark whose contract
 * they cannot see, and none that stands in: the file it was made of can be one of something hidden.
 *
 * A run has an end (the reader's time, and ITEMS_MAX things). What it did not reach says so and counts as not looked at.
 *
 * Pure but for the files the reader opens. No value of a contract or a sample is in anything here.
 */

import fs from "node:fs";
import path from "node:path";
import { ackProblems, ACKS_KEY, findingId, readAcks, writeAcks } from "./ackData.js";
import { realCodeRoot, type CodePlace } from "./codeFiles.js";
import {
  CONTRACT_KEY,
  CONTRACT_SEEN_KEY,
  contractId,
  contractKey,
  coversMark,
  isContractKind,
  isSamePlace,
  markProblems,
  marksToCompare,
  pointerKey,
  storedContracts,
  storedMarks,
  writeMarks,
  type ContractIdentity,
  type StoredMark,
} from "./contractData.js";
import { ContractReader, ContractText, STOPPED, type ContractCode, type ContractMemo, type ContractPlace, type Difference, type NoLook, type Seen } from "./contractReader.js";
import { byText } from "./contractCanon.js";
import { operationFinder, SHAPE_VERSION, type ContractOperation } from "./contractShape.js";
import { operationsFor } from "./endpoints.js";
import type { ComputedFindings } from "./findingChecks.js";
import { lineName, type FindingKey, type Hides } from "./findings.js";
import { endpointsOf, endpointWords, ImpactIndex, type ContractImpact, type ContractUser } from "./impact.js";
import { EXAMPLE_KEY, ModelError, type Index } from "./modelEdits.js";
import { groupBy, nameIn, type AccessFacts, type OrProblem } from "./rules/context.js";
import { cleanAttacher, str, terminalLine, withRealpathMemo } from "./util.js";
import { contractChangesText, fieldsApartText, firstOf, operationOfPointer, operationWords, REFERS_ELSEWHERE } from "../shared/contractText.js";
import {
  CONTRACT_MARKS_MAX,
  type ContractChange,
  type ContractDirection,
  type ContractItem,
  type ContractMark,
  type ContractRef,
  type ContractRow,
  type ContractsResponse,
  type ContractState,
  type Endpoint,
  type Finding,
} from "../shared/types.js";

// ------------------------------------------------------------------ what is found

/** What an item was when somebody checked it. */
export interface CheckedAs {
  mark: StoredMark;
  /** What the mark is of (`contractKey`). */
  key: string;
  /** It is of a file that was moved. */
  isMoved: boolean;
}

/** One operation, message or schema of a contract, as one consumer's relationship sees it. */
export interface FoundItem {
  /** The same on every run; items of one relationship that share it are of the same thing. */
  id: string;
  /** What it is of: what a mark of it says. */
  of: ContractIdentity & { direction?: ContractDirection };
  /** In words, on one line: "POST /api/payments", or the names of the data. */
  what: string;
  /** The consumer: its relationship, and the element that uses it. */
  relationshipId: string;
  elementId: string;
  state: ContractState;
  /** The fingerprint now; GONE for an operation that is not in the file any more; null when it cannot be told. */
  hash: string | null;
  checked: CheckedAs | null;
  changes: ContractChange[];
  /** For `changed`: the fields that are different. */
  apart: Difference["apart"] | null;
  /** For `unreadable` and `not-checked`: why, in words that follow the name of the file and a colon. */
  why: string | null;
  refsElsewhere: boolean;
  /** The finding about it, by its key: of its contract when that cannot be read. Null for one that is as it was checked, or that dp may not look at. */
  finding: FindingKey | null;
  /** The text it was read from, for a mark. */
  text: ContractText | null;
}

/** Why dp cannot use a contract, or a part of it. */
export interface FoundProblem {
  state: NoLook["state"];
  /** The file, a colon and the reason, on one line and without a full stop. */
  text: string;
  /** The finding about it; null when dp may not look. */
  finding: FindingKey | null;
  /** The relationships whose use of the contract the text tells of; none when it tells of the contract itself. */
  lines: string[];
}

/** One contract of a relationship. */
export interface FoundContract extends Pick<ContractImpact, "relationshipId" | "ref" | "producers" | "data" | "cannotTell" | "restsOn"> {
  items: FoundItem[];
  problems: FoundProblem[];
}

export interface ContractsFound {
  /** In the order of the model's relationships, then as they are stored. */
  contracts: FoundContract[];
  /** That no contract file was looked at, and why, as a sentence; null when they were, or when no contract names one. */
  notChecked: string | null;
  /** What the person this was made for may not see; null: they see all. Everything else here is of the whole model. */
  hides: Hides | null;
  /** The time was over, or there was too much, before everything was looked at: what was not reached says so. */
  isCut: boolean;
  /** Of a relationship: by the file that its marks name and no contract does any more, the one that took its place (`Engine.movesOn`). */
  movesOn: (line: string) => Moves;
}

/** Files by their kind and name (`placeOf`), each with the name of the one that took its place. */
export type Moves = ReadonlyMap<string, string>;

export interface ContractsInput {
  index: Index;
  /** Where the files are, and what dp may read of them; or why they are not looked at. */
  code: OrProblem<ContractCode>;
  /** What the lines say of data (`RuleContext.held`, or `heldFacts` in impact.ts). */
  facts: () => AccessFacts;
  hides?: Hides | null;
  /** What is remembered of the texts between runs; left out: what all runs share. */
  memo?: ContractMemo;
}

/** What stands for the fingerprint of an operation that is not in the file any more. */
export const GONE = "gone";

// ------------------------------------------------------------------ the engine

/** The files that the contracts of these models name, each once (for a `ContractReader`); null when they have no contract at all. */
export function contractFilesIn(...models: readonly Pick<Index, "relationships">[]): string[] | null {
  const files = new Set<string>();
  let hasOne = false;
  for (const { relationships } of models) {
    for (const r of relationships.values()) {
      if (!r.properties?.[CONTRACT_KEY]) continue;
      for (const ref of storedContracts(r)) {
        hasOne = true;
        if (ref.file !== undefined && isContractKind(ref.kind)) files.add(ref.file);
      }
    }
  }
  return hasOne ? [...files] : null;
}

/** Every contract of a version with its items; null when it has none, which costs one look at each relationship. */
export function contractsOf({ index, code, facts, hides, memo }: ContractsInput): ContractsFound | null {
  const files = contractFilesIn(index);
  if (!files) return null;
  return withRealpathMemo(() => {
    const reader = new ContractReader(code, files, memo);
    const engine = new Engine(index, reader, facts, hides ?? null);
    const contracts = engine.run();
    return {
      contracts,
      notChecked: files.length && reader.closed !== null ? `Contract files were not checked: ${reader.closed}` : null,
      hides: hides ?? null,
      // Asked for when it is needed: where the files went is looked for after the run too.
      get isCut() {
        return engine.isCut || reader.isCut;
      },
      movesOn: (line) => engine.movesOn(line),
    };
  });
}

/** What a mark on a relationship is of; one of a sample without a file always says whose. */
const keyOn = (line: string, m: ContractIdentity): string => contractKey(m.kind === "sample" && m.file === undefined ? { ...m, line: m.line ?? line } : m);

/** Whether a mark was made from the form of the fingerprint that this dp makes. */
const isOfThisForm = (m: Pick<ContractMark, "hash">): boolean => m.hash.startsWith(`${SHAPE_VERSION}:`);

/** The longest text of a file in a sentence, and the most names of data or endpoints that say what an item is. */
const WORDS_MAX = 200;
const NAMES_SHOWN = 5;
/** A reason as a sentence of its own, without its full stop; the name of dp stays as it is written. */
const asSentence = (text: string): string => (text.startsWith("dp ") ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`);
/** What an item is that is of the example data of a relationship, when nothing says which data or endpoints it is of. */
const THE_EXAMPLE = "the example data";
/** What an item is, at the start of a sentence: a name of the model or a file stays as it is. */
const asSubject = ({ what }: Pick<FoundItem, "what">): string => (what === THE_EXAMPLE ? asSentence(what) : what);
/** A text of a file or the model as a sentence shows it. */
function inWords(text: string): string {
  const line = terminalLine(text).trim();
  return line.length > WORDS_MAX ? `${line.slice(0, WORDS_MAX)}…` : line;
}

const ELSEWHERE = "in another file, which dp does not follow";
const PLACE_EXAMPLE = "One looks like /paths/~1api~1payments/post, which is POST /api/payments: inside the path, write / as ~1";

/** The most things that one run compares: a file and a model made for it can have millions. */
const ITEMS_MAX = 5_000;
/** The most bases of a whole file that an operation without a place in it is looked for behind. */
const BASES_MAX = 50;
/** The most changes that one list of contracts holds, over all its items: a mark held against a file can differ in thousands of fields, for thousands of items. The sentence about an item counts them all. */
const CHANGES_MAX = 100_000;
/** The part of a contract that cannot be used when its relationship does not say which operations it uses (a key fact of `contract/unreadable`). */
const NO_ENDPOINTS = "endpoints";
const NOT_REACHED: NoLook = { state: "not-checked", why: STOPPED };

/** A contract file of one kind, as one text. */
const placeOf = ({ kind, file }: ContractIdentity): string => JSON.stringify([kind, file ?? ""]);
const fileIn = (place: string): string => (JSON.parse(place) as [string, string])[1];
/** What a contract or a mark is of within its file, to look it up by: the operation without the names of its path parameters, or the pointer, and the direction. */
const withinOf = ({ kind, pointer, direction }: ContractIdentity): string => JSON.stringify([pointerKey(kind, pointer), direction ?? ""]);
/** Whether two are of the same thing, each in its own file. */
const isSameWithin = (a: ContractIdentity, b: ContractIdentity): boolean => a.kind === b.kind && a.direction === b.direction && isSamePlace(a.kind, a.pointer, b.pointer);

const NO_MOVES: Moves = new Map();
/** How well a file fits what somebody checked in another one: how much of it is exactly as it was, whether the file has the same name, how much of it is there at all, and whether nobody checked anything in the file yet. */
type Fit = readonly [same: number, isNamed: number, has: number, isFree: number];
const byFit = (a: Fit, b: Fit): number => b[0] - a[0] || b[1] - a[1] || b[2] - a[2] || b[3] - a[3];

type User = Pick<ContractUser, "relationshipId" | "elementId">;
/** What an item is now. */
type Now = { look: Seen; text: ContractText } | { gone: true } | { no: NoLook; finding: FindingKey | null };

class Engine {
  private readonly impact: ImpactIndex;
  private impacts: readonly ContractImpact[] = [];
  private readonly marks = new Map<string, Map<string, StoredMark>>();
  /** The marks of a relationship that name a file, by `placeOf` and `withinOf`. */
  private readonly within = new Map<string, Map<string, { key: string; mark: StoredMark }[]>>();
  private readonly moves = new Map<string, Moves>();
  /** By relationship, the contracts of a file that are about it. */
  private about: Map<string, ContractRef[]> | null = null;
  private items = 0;
  /** The problems of each contract, by the state and the part. */
  private readonly problems = new WeakMap<FoundContract, Map<string, FoundProblem>>();
  /** Not everything was looked at. */
  isCut = false;

  constructor(
    private readonly idx: Index,
    private readonly reader: ContractReader,
    facts: () => AccessFacts,
    private readonly hides: Hides | null,
  ) {
    this.impact = new ImpactIndex(idx, reader.operations, facts, { isHidden: hides ? (id) => hides.any([id]) : undefined, isOver: () => reader.isOver() });
  }

  run(): FoundContract[] {
    this.impacts = this.impact.contracts();
    return this.impacts.map((impact) => {
      const { relationshipId, ref, producers, data, cannotTell, restsOn } = impact;
      const out: FoundContract = { relationshipId, ref, producers, data, cannotTell, restsOn, items: [], problems: [] };
      if (!isContractKind(ref.kind)) this.problem(out, "", { state: "unreadable", why: `this version of dp cannot read a contract of the kind "${inWords(ref.kind)}"` });
      else if (ref.kind === "openapi") this.ofOpenApi(impact, out);
      else this.ofSchema(impact, out);
      return out;
    });
  }

  // ---------------------------------------------------------------- marks

  private marksOn(line: string): Map<string, StoredMark> {
    let marks = this.marks.get(line);
    if (!marks) this.marks.set(line, (marks = new Map(marksToCompare(this.idx.relationships.get(line)).map((m) => [keyOn(line, m), m]))));
    return marks;
  }

  /** The mark on a relationship that is of the same thing as `of`, in the file of a place. */
  private markIn(line: string, place: string, of: ContractIdentity): { key: string; mark: StoredMark } | null {
    let within = this.within.get(line);
    if (!within) {
      const all = [...this.marksOn(line)].map(([key, mark]) => ({ key, mark }));
      this.within.set(line, (within = groupBy(all, ({ mark }) => `${placeOf(mark)} ${withinOf(mark)}`)));
    }
    return within.get(`${place} ${withinOf(of)}`)?.find(({ mark }) => isSameWithin(mark, of)) ?? null;
  }

  /** The contracts of a file that are about a relationship: its own, and those of others that it uses, or may. */
  private refsAbout(line: string): readonly ContractRef[] {
    if (!this.about) {
      this.about = new Map();
      for (const { relationshipId, ref, users, unmatched, cannotTell } of this.impacts) {
        if (ref.file === undefined) continue;
        for (const id of new Set([relationshipId, ...users.map((u) => u.relationshipId), ...unmatched.map((u) => u.relationshipId), ...cannotTell])) {
          const refs = this.about.get(id);
          if (refs) refs.push(ref);
          else this.about.set(id, [ref]);
        }
      }
    }
    return this.about.get(line) ?? [];
  }

  /**
   * Where the files went that somebody checked on a relationship: a file that its marks name and no contract about it does any more, to one
   * that a contract about it names. Each goes to the one that fits best (`fit`), and one takes the place of one. Where two fit as well as
   * each other dp does not choose. The new file can have marks already, of who may not see the old ones or of a draft: they come first, and
   * the old ones are of the rest.
   */
  movesOn(line: string): Moves {
    const known = this.moves.get(line);
    if (known) return known;
    const marks = [...this.marksOn(line).values()].filter((m) => m.file !== undefined);
    const refs = marks.length ? this.refsAbout(line) : [];
    const files = new Set(refs.map((r) => r.file));
    const lost = groupBy(marks, (m) => (files.has(m.file) ? null : placeOf(m)));
    const taken = new Set(marks.map(placeOf));
    const named = lost.size ? groupBy(refs, placeOf) : new Map<string, ContractRef[]>();
    const pairs: { from: string; to: string; file: string; fit: Fit; date: string }[] = [];
    for (const [from, of] of lost) {
      for (const [to, by] of named) {
        const fit = this.fit(of, by, taken.has(to) ? (m) => this.markIn(line, to, m) !== null : null);
        if (fit) pairs.push({ from, to, file: by[0]!.file!, fit, date: of.reduce((d, m) => (m.date > d ? m.date : d), "") });
      }
    }
    const moves = new Map<string, string>();
    // Of two old files that fit as well the one that was checked last counts: the other one was there before it.
    const order = (a: (typeof pairs)[number], b: (typeof pairs)[number]): number => byFit(a.fit, b.fit) || byText(b.date, a.date);
    let left = pairs.sort(order);
    while (left.length) {
      const best = left[0]!;
      const alike = left.filter((p) => (p.from === best.from || p.to === best.to) && !order(p, best));
      if (alike.length === 1) moves.set(best.from, best.file);
      left = left.filter((p) => !alike.some((x) => p.from === x.from || p.to === x.to));
    }
    // The time was over on the way: a file that was not looked at could fit better.
    const found = moves.size && !this.reader.isOver() ? moves : NO_MOVES;
    this.moves.set(line, found);
    return found;
  }

  /** How well a file fits these marks of another one; null when it has nothing of what they are of, or somebody checked all of that there (`isMarked`; null for a file without marks). */
  private fit(marks: readonly StoredMark[], refs: readonly ContractRef[], isMarked: ((m: StoredMark) => boolean) | null): Fit | null {
    const { kind, file } = refs[0]!;
    if (kind !== marks[0]!.kind || file === undefined) return null;
    const text = this.reader.at(file);
    let [same, has, left] = [0, 0, 0];
    for (const m of marks) {
      const mark = { ...m, file };
      if (this.reader.isOver() || !refs.some((r) => r.direction === m.direction && coversMark(r, "", mark, ""))) continue;
      const look = text instanceof ContractText ? text.look(mark as ContractPlace) : text;
      if (look.state !== "seen" && look.gone) continue;
      has++;
      if (!isMarked?.(m)) left++;
      if (look.state === "seen" && look.hash === m.hash) same++;
    }
    const name = (f: string): string => f.slice(f.lastIndexOf("/") + 1);
    return left ? [same, name(marks[0]!.file!) === name(file) ? 1 : 0, has, isMarked ? 0 : 1] : null;
  }

  /** The files whose marks count for one: itself, and the one it took the place of. Who may not see all is not told of that one: it can be the file of something they do not see. */
  private placesFor(line: string, ref: ContractIdentity): string[] {
    const from = this.hides || !this.marksOn(line).size ? [] : [...this.movesOn(line)].flatMap(([was, file]) => (file === ref.file && was === placeOf({ ...ref, file: fileIn(was) }) ? [was] : []));
    return [placeOf(ref), ...from];
  }

  /** What something was when somebody checked it on this relationship. */
  private checkedAs(line: string, of: ContractIdentity): CheckedAs | null {
    const marks = this.marksOn(line);
    if (!marks.size) return null;
    const key = contractKey(of);
    const mark = marks.get(key);
    if (mark) return { mark, key, isMoved: false };
    if (of.file === undefined) return null;
    for (const place of this.placesFor(line, of)) {
      const found = this.markIn(line, place, of);
      if (!found) continue;
      // The file can have both: then the mark is of the operation that is called what the mark says.
      const now = of.kind === "openapi" ? this.operationIn(of.file, found.mark.pointer) : null;
      if (!now || now.pointer === of.pointer) return { ...found, isMoved: found.mark.file !== of.file };
    }
    return null;
  }

  /** The operation that a pointer leads to in an OpenAPI file; null when there is none, or dp cannot read the file. */
  private operationIn(file: string, pointer: string | undefined): ContractOperation | null {
    const api = this.reader.api({ kind: "openapi", file });
    return "state" in api ? null : operationFinder(api.operations)(pointer ?? "");
  }

  /** The operations of an OpenAPI contract that somebody checked on this relationship, by their pointers, whatever is in the file now. */
  private pointersChecked(line: string, ref: ContractRef): string[] {
    if (!this.marksOn(line).size) return [];
    const places = this.placesFor(line, ref);
    return [...this.marksOn(line).values()].flatMap((m) =>
      m.pointer && m.direction === ref.direction && places.includes(placeOf(m)) && coversMark(ref, line, { ...m, file: ref.file }, line) ? [m.pointer] : [],
    );
  }

  /** Whether another OpenAPI contract about this relationship is of an operation that its file has: one that covers the same directions of it. */
  private isInAnother(line: string, ref: ContractRef, pointer: string): boolean {
    return this.refsAbout(line).some((r) => r.kind === "openapi" && r.file !== ref.file && coversMark(r, "", { ...ref, file: r.file, pointer }, "") && this.operationIn(r.file!, pointer) !== null);
  }

  // ---------------------------------------------------------------- items

  /** Whether nothing more is looked at. The contract that it stops at, and each one after it, says so. */
  private isStopped(out: FoundContract): boolean {
    if (!this.isCut && this.items < ITEMS_MAX && !this.reader.isOver()) return false;
    if (out.ref.file !== undefined && this.reader.closed !== null) return false; // nothing is opened: that is what is said of each
    this.isCut = true;
    this.problem(out, "", NOT_REACHED);
    return true;
  }

  private item(out: FoundContract, of: FoundItem["of"], what: string, { relationshipId, elementId }: User, now: Now): void {
    const checked = this.checkedAs(relationshipId, of);
    // The time was over while dp looked for where a file went: whether somebody checked it is not known.
    if (!checked && !("no" in now) && this.marksOn(relationshipId).size && this.isStopped(out)) now = { no: NOT_REACHED, finding: null };
    this.items++;
    const item: FoundItem = {
      id: contractId(of),
      of,
      what,
      relationshipId,
      elementId,
      state: "unchecked",
      hash: null,
      checked,
      changes: [],
      apart: null,
      why: null,
      refsElsewhere: false,
      finding: null,
      text: null,
    };
    out.items.push(item);
    if ("no" in now) {
      item.state = now.no.state;
      item.why = now.no.why;
      item.finding = now.finding;
      return;
    }
    if ("gone" in now) {
      item.state = "breaking";
      item.hash = GONE;
      item.changes = [{ kind: "removed-operation", part: "", path: "" }];
    } else {
      const { look, text } = now;
      item.hash = look.hash;
      item.refsElsewhere = look.refsElsewhere;
      item.text = text;
      if (checked?.mark.hash === look.hash) item.state = "same";
      else if (checked && isOfThisForm(checked.mark)) {
        const { changes, apart } = text.difference(of, checked.mark);
        item.state = changes.length ? "breaking" : "changed";
        item.changes = changes;
        if (!changes.length) item.apart = apart;
      }
    }
    item.finding = keyOf(item, item.state);
  }

  /** Say that a contract, or a `part` of it, cannot be used. `line`: whose use of it says so. Gives back the finding about it. */
  private problem(out: FoundContract, part: string, { state, why }: NoLook, line?: string): FindingKey | null {
    const lines = line === undefined ? [] : [line];
    const key = `${state} ${part}`;
    const known = this.problems.get(out)?.get(key);
    if (known) {
      known.lines.push(...lines);
      return known.finding;
    }
    const { relationshipId, ref } = out;
    const facts = [ref.kind, ref.file ?? "", ref.pointer ?? "", ref.direction ?? "", part];
    const finding: FindingKey | null = state === "unreadable" ? { rule: "contract/unreadable", target: { type: "relationship", id: relationshipId }, facts } : null;
    const problem: FoundProblem = { state, text: ref.file === undefined ? why : `${ref.file}: ${why}`, finding, lines };
    out.problems.push(problem);
    this.problems.set(out, (this.problems.get(out) ?? new Map<string, FoundProblem>()).set(key, problem));
    return finding;
  }

  /** A JSON Schema or a sample: one thing, the same for everybody who uses it. */
  private ofSchema({ relationshipId, ref, users }: ContractImpact, out: FoundContract): void {
    if (this.isStopped(out)) return;
    let text: ContractText | NoLook;
    if (ref.file !== undefined) text = this.reader.at(ref.file);
    else {
      const example = str(this.idx.relationships.get(relationshipId)?.properties?.[EXAMPLE_KEY]);
      text = example.trim() ? this.reader.example(example) : { state: "unreadable", why: "there is no example data on the relationship" };
    }
    let now: Now;
    if (text instanceof ContractText) {
      const look = text.look(ref);
      if (look.state === "seen") now = { look, text };
      else {
        const no = ref.file === undefined ? { ...look, why: `the example data of the relationship cannot be used: ${look.why}` } : look;
        now = { no, finding: this.problem(out, look.inFile ? ref.pointer || "schema" : "", no) };
      }
    } else now = { no: text, finding: this.problem(out, "", text) };
    const of: FoundItem["of"] = { kind: ref.kind, file: ref.file, pointer: ref.pointer, direction: ref.direction, ...(ref.file === undefined && { line: relationshipId }) };
    const place = inWords([ref.file, ref.pointer].filter(Boolean).join(" ")) || THE_EXAMPLE;
    for (const u of users) {
      if (this.isStopped(out)) return;
      const names = u.data.length ? u.data : u.endpoints.map(endpointWords);
      this.item(out, of, names.length ? inWords(firstOf(names, NAMES_SHOWN, ", ")) : place, u, now);
    }
  }

  private ofOpenApi(impact: ContractImpact, out: FoundContract): void {
    if (this.isStopped(out)) return;
    const { ref, users, unmatched } = impact;
    const ofPointer = (pointer: string): FoundItem["of"] => ({ kind: ref.kind, file: ref.file, pointer, direction: ref.direction });
    const file = this.reader.at(ref.file!);
    const api = file instanceof ContractText ? file.operations() : file;
    if ("state" in api || !(file instanceof ContractText)) {
      this.ofClosedApi(impact, out, "state" in api ? api : { state: "unreadable", why: "it cannot be read" });
      return;
    }

    const find = operationFinder(api.operations);
    /** An operation that is not in the file: gone when somebody checked it, else a mistake, or in another file. A pointer that leads to no operation at all goes by itself: it has neither a method nor a path. */
    const missing = (op: ContractOperation, u: User): void => {
      const [of, what] = [ofPointer(op.pointer), inWords(op.path ? endpointWords(op) : op.pointer)];
      const isElsewhere = api.pathsElsewhere.includes(op.path);
      if (!isElsewhere && this.checkedAs(u.relationshipId, of)) {
        this.item(out, of, what, u, { gone: true });
        return;
      }
      const no: NoLook = {
        state: "unreadable",
        why: isElsewhere ? `${what} is ${ELSEWHERE}` : op.path ? `it has no operation for ${what}` : `"${what}" is not the place of an operation. ${PLACE_EXAMPLE}`,
      };
      this.item(out, of, what, u, { no, finding: this.problem(out, op.pointer, no, u.relationshipId) });
    };
    for (const u of users) {
      for (const op of u.operations) {
        if (this.isStopped(out)) return;
        if (!find(op.pointer)) {
          missing(op, u);
          continue;
        }
        const [of, what] = [ofPointer(op.pointer), inWords(endpointWords(op))];
        const look = file.look(of);
        if (look.state === "seen") this.item(out, of, what, u, { look, text: file });
        else this.item(out, of, what, u, { no: look, finding: this.problem(out, op.pointer, { ...look, why: `${what}: ${look.why}` }, u.relationshipId) });
      }
    }
    if (ref.pointer) return;
    // Else it looks like a contract that is watched, while no change of the file would be told for this relationship.
    if (!endpointsOf(this.idx.relationships.get(impact.relationshipId)!).length) {
      this.problem(out, NO_ENDPOINTS, {
        state: "unreadable",
        why: "the relationship names no endpoints, so dp does not know which operations it uses. Add its endpoints, or name one operation in the contract",
      });
    }

    // What somebody checked, what the endpoints still name, and what is not in the file any more.
    const bases = [...new Set(api.operations.flatMap((op) => op.bases))].slice(0, BASES_MAX);
    const lines = new Map([...users, ...unmatched].map((u) => [u.relationshipId, u]));
    const checked = new Map<string, Set<string>>();
    const gone = new Map<string, ContractOperation>();
    for (const line of lines.keys()) {
      const pointers = this.pointersChecked(line, ref).filter((p) => !find(p) && !this.isInAnother(line, ref, p));
      if (pointers.length) checked.set(line, new Set(pointers));
      for (const pointer of pointers) {
        const op = operationAt(pointer, bases);
        if (op) gone.set(pointer, op);
      }
    }
    const own = unmatched.find((u) => u.relationshipId === impact.relationshipId);
    if (!gone.size && !own) return;
    const goneOps = new Set(gone.values());
    const named = operationsFor([...api.operations, ...goneOps]);
    /** The endpoints of the contract's own relationship whose operation was there. */
    const settled = new Set<string>();
    for (const [line, pointers] of checked) {
      const theirs = new Set<ContractOperation>();
      for (const e of endpointsOf(this.idx.relationships.get(line)!)) {
        for (const op of named(e)) {
          if (!goneOps.has(op) || !pointers.has(op.pointer)) continue;
          theirs.add(op);
          if (line === own?.relationshipId) settled.add(endpointWords(e));
        }
      }
      for (const op of theirs) missing(op, lines.get(line)!);
    }
    // Together with the rest of each relationship.
    const place = new Map([...lines.keys()].map((id, i) => [id, i]));
    out.items.sort((x, y) => (place.get(x.relationshipId) ?? 0) - (place.get(y.relationshipId) ?? 0));
    const inOther = operationsFor(api.pathsElsewhere.map((at): ContractOperation => ({ method: "*", path: at, pointer: "", bases })));
    // The relationship can have an OpenAPI file for each of its endpoints: only what none of them has is a mistake, and the first one says it.
    const all = storedContracts(this.idx.relationships.get(impact.relationshipId)).filter((r) => r.kind === "openapi");
    const others = all.filter((r) => contractKey(r) !== contractKey(ref));
    const first = all.find((r) => !r.pointer);
    const isFirst = !first || contractKey(first) === contractKey(ref);
    // Who may not see one of them is not told that there is one.
    const files = others.filter((r) => r.file !== ref.file && !this.hides?.path(r.file ?? ""));
    /** Whether another one is of it, or may be: its file cannot be read. */
    const isOf = (r: ContractRef, e: Endpoint): boolean => {
      const ops = this.impact.inFile(r, e);
      return !ops || ops.some((op) => !r.pointer || isSamePlace(r.kind, r.pointer, op.pointer));
    };
    for (const e of own?.endpoints ?? []) {
      if (this.isStopped(out)) return;
      const words = endpointWords(e);
      const shown = inWords(words);
      if (settled.has(words)) continue;
      const isElsewhere = inOther(e).length > 0;
      if (!isElsewhere && (!isFirst || others.some((r) => isOf(r, e)))) continue;
      this.problem(out, words, {
        state: "unreadable",
        why: isElsewhere
          ? `${shown} is ${ELSEWHERE}`
          : `it has no operation for ${shown}${files.length && files.every((r) => this.impact.inFile(r, e)?.length === 0) ? ", and neither have the other OpenAPI files of this relationship" : ""}`,
      });
    }
  }

  /** An OpenAPI contract whose file dp cannot read or may not: what somebody uses is only known where a pointer or a mark says it. */
  private ofClosedApi({ ref, users, cannotTell }: ContractImpact, out: FoundContract, no: NoLook): void {
    const finding = this.problem(out, "", no);
    const lines = new Map<string, User & { pointers: string[] }>();
    for (const u of users) lines.set(u.relationshipId, { ...u, pointers: u.operations.map((op) => op.pointer) });
    for (const id of cannotTell) if (!lines.has(id)) lines.set(id, { relationshipId: id, elementId: this.idx.relationships.get(id)!.sourceId, pointers: [] });
    for (const u of lines.values()) {
      if (this.isStopped(out)) return;
      for (const pointer of new Set([...u.pointers, ...this.pointersChecked(u.relationshipId, ref)])) {
        this.item(out, { kind: ref.kind, file: ref.file, pointer, direction: ref.direction }, inWords(operationWords(pointer) ?? pointer), u, { no, finding });
      }
    }
  }
}

/** The operation that a pointer of a mark names; null when it names none. */
function operationAt(pointer: string, bases: string[]): ContractOperation | null {
  const operation = operationOfPointer(pointer);
  return operation && { ...operation, pointer, bases };
}

// ------------------------------------------------------------------ the findings about it

const RULE_OF = { breaking: "contract/breaking", changed: "contract/changed", unchecked: "contract/unchecked" } as const satisfies Partial<Record<ContractState, FindingKey["rule"]>>;

/**
 * The finding about an item, by its key: on the consumer's relationship, with what it is of and what that is now, so an acknowledgement
 * ends when the contract changes again. Of a sample without a file it says whether the example is the relationship's own or another
 * one's, and never which: a key names no other object. Items that share a key are one finding.
 */
function keyOf({ of, relationshipId, hash }: Pick<FoundItem, "of" | "relationshipId" | "hash">, state: ContractState): FindingKey | null {
  if (state !== "breaking" && state !== "changed" && state !== "unchecked") return null;
  const whose = of.file !== undefined ? "" : of.line === relationshipId ? "own" : "other";
  const facts = [of.kind, of.file ?? "", of.pointer ?? "", of.direction ?? "", whose];
  return { rule: RULE_OF[state], target: { type: "relationship", id: relationshipId }, facts: state === "unchecked" ? facts : [...facts, hash ?? ""] };
}

/** The ID of the finding with a key, as `finish` (findings.ts) gives it to the only one with it. */
export const idOf = (k: FindingKey): string => findingId(k.rule, k.target, k.facts);

// ------------------------------------------------------------------ in words

/** What is different, as sentences: the fields that are not the same, or that dp cannot name it. */
export const differenceText = ({ apart }: Pick<FoundItem, "apart">): string =>
  (apart && fieldsApartText(apart)) || "It is no field and no type, so dp cannot name it. It can be a limit or a list of allowed values.";

/** Why dp cannot use a contract, as a sentence; one that starts with the name of a file starts with it as it is. */
export const problemText = ({ ref }: Pick<FoundContract, "ref">, { text }: Pick<FoundProblem, "text">): string => `${ref.file === undefined ? asSentence(text) : text}.`;

/** What an item is, as sentences. */
export function itemText(item: FoundItem): string {
  const { state, checked, why, of, changes } = item;
  const about = of.file === undefined ? asSentence(why ?? "") : `${of.file}: ${why}`;
  const said: Record<ContractState, () => string> = {
    same: () => "As it was when it was checked.",
    breaking: () => `Breaking: ${contractChangesText(changes)}.`,
    changed: () => `Changed since it was checked, impact unknown. ${differenceText(item)}`,
    unchecked: () => (checked ? `It was checked on ${checked.mark.date} by a version of dp that compares in another way, so dp cannot say whether it changed since.` : "Not checked yet."),
    unreadable: () => `dp cannot read it. ${about}.`,
    "not-checked": () => `dp did not look at it. ${about}.`,
  };
  return [said[state](), ...(checked?.isMoved ? [`It was checked when the file was ${checked.mark.file}.`] : []), ...(item.refsElsewhere ? [REFERS_ELSEWHERE] : [])].join(" ");
}

// ------------------------------------------------------------------ for the API

/** Whether a contract tells of something hidden: it is on a hidden relationship or in a closed file, or one of its makers or holders is hidden. */
export const hidesContract = (hides: Hides, c: Pick<FoundContract, "relationshipId" | "ref" | "producers" | "restsOn">): boolean =>
  hides.any([c.relationshipId, ...c.producers, ...c.restsOn]) || (c.ref.file !== undefined && hides.path(c.ref.file));

/** The contracts and the items that the person the run was made for may see: not a contract on a hidden relationship or in a closed file, nor one of whose makers or holders is hidden. */
function seenOf({ contracts, hides }: ContractsFound): readonly FoundContract[] {
  if (!hides) return contracts;
  return contracts
    .filter((c) => !hidesContract(hides, c))
    .map((c) => ({
      ...c,
      items: c.items.filter((i) => !hides.any([i.relationshipId, i.elementId])),
      cannotTell: c.cannotTell.filter((id) => !hides.any([id])),
      problems: c.problems.filter(({ lines }) => !lines.length || !lines.every((id) => hides.any([id]))),
    }));
}

/**
 * The contracts of a version as `GET /api/contracts` and `dp contracts` give them, from one run of the checks (`computeFindings`): so the
 * IDs of the findings, what is acknowledged, which rules are off and what the person may not see are those of that run.
 */
export function contractsResponse({ index, run }: { index: Index | null; run: Pick<ComputedFindings, "items" | "contracts"> }): ContractsResponse {
  if (!run.contracts || !index) return { contracts: [], notChecked: null };
  const findings = new Map<string, Finding>(run.items.map(({ finding }) => [finding.id, finding]));
  /** Null for a finding of a rule that is off, or one that tells of something hidden. */
  const about = (key: FindingKey | null): Pick<ContractItem, "finding" | "acknowledged"> => {
    const finding = key ? findings.get(idOf(key)) : undefined;
    return { finding: finding?.id ?? null, acknowledged: !!finding?.acknowledged };
  };
  let left = CHANGES_MAX;
  const listed = (changes: ContractChange[]): ContractChange[] => {
    const some = changes.length > left ? changes.slice(0, left) : changes;
    left -= some.length;
    return some;
  };
  const contracts = seenOf(run.contracts).map((c): ContractRow => ({
    relationshipId: c.relationshipId,
    ref: c.ref,
    producers: c.producers.map((id) => ({ id, name: nameIn(index, id) })),
    items: c.items.map((i): ContractItem => {
      const mark = i.checked?.mark;
      return {
        id: i.id,
        what: i.what,
        consumer: { elementId: i.elementId, name: nameIn(index, i.elementId), relationshipId: i.relationshipId },
        state: i.state,
        hash: i.hash,
        changes: listed(i.changes),
        text: itemText(i),
        checked: mark ? { ...(mark.by === undefined ? {} : { by: mark.by }), date: mark.date } : null,
        ...about(i.finding),
      };
    }),
    cannotTell: c.cannotTell.length,
    problems: c.problems.map((p) => ({ text: problemText(c, p), ...about(p.finding) })),
  }));
  return { contracts, notChecked: contracts.some((c) => c.ref.file !== undefined) ? run.contracts.notChecked : null };
}

// ------------------------------------------------------------------ marks

/** One thing to mark as checked. */
export interface ItemToMark {
  of: FoundItem["of"];
  /** What it is now; null for an operation that is gone, whose mark goes. */
  now: Pick<ContractMark, "hash" | "fields" | "cut"> | null;
  /** The mark it was compared with, by what that is of: this one takes its place. */
  was: string | null;
  /** The findings that the mark answers. */
  findings: string[];
}

/** What a person marks as checked on one relationship. */
export interface MarkPlan {
  relationshipId: string;
  items: ItemToMark[];
  /** The marks (`contractKey`) that something on this relationship is compared with now. */
  inUse: ReadonlySet<string>;
  /** The files that took the place of others: their marks go along with the first one that is marked. */
  moves: Moves;
  /** The run ended before everything was looked at: what is in use, and what moved where, is not all known. */
  isCut: boolean;
}

/** What a person marks is not what they were shown: the contract changed since, or is not there any more. */
export class ContractMoved extends ModelError {}

/**
 * What a person marks as checked on one relationship, as it is now. `asked`: the items by ID, each with the fingerprint they were shown.
 * Throws `ContractMoved` when one is not that any more, or is not there for this person, and `ModelError` for one that dp cannot look at.
 */
export function markPlan(found: ContractsFound | null, relationshipId: string, asked: readonly { id: string; hash: string | null }[]): MarkPlan {
  const all = found?.contracts.flatMap((c) => c.items.filter((i) => i.relationshipId === relationshipId)) ?? [];
  const here = found ? seenOf(found).flatMap((c) => c.items.filter((i) => i.relationshipId === relationshipId)) : [];
  // Items can share a finding: an acknowledgement of it stays while it is still about one that is not marked now.
  const ids = new Set(asked.map((x) => x.id));
  const open = new Set(all.flatMap((i) => (i.finding && !ids.has(i.id) ? [idOf(i.finding)] : [])));
  const items = asked.map(({ id, hash }): ItemToMark => {
    const item = here.find((i) => i.id === id);
    if (!item) throw new ContractMoved("That contract is not here any more. Look at the list again.");
    if (item.state === "unreadable" || item.state === "not-checked") throw new ModelError(`${asSubject(item)} cannot be marked as checked. ${itemText(item)}`);
    if (item.hash !== hash) throw new ContractMoved(`${asSubject(item)} changed since you looked at it. Look at it again, then mark it as checked.`);
    const answered = [item.finding, keyOf(item, "unchecked")].flatMap((k) => (k ? [idOf(k)] : []));
    const rest = { of: item.of, was: item.checked?.key ?? null, findings: [...new Set(answered)].filter((f) => !open.has(f)) };
    if (item.hash === GONE) return { ...rest, now: null };
    const shape = item.text?.shape(item.of);
    if (!shape || "state" in shape) throw new ModelError(`${asSubject(item)} cannot be marked as checked: dp cannot read it.`);
    return { ...rest, now: { hash: shape.hash, fields: shape.fields, ...(shape.cut && { cut: true as const }) } };
  });
  const moves = found?.movesOn(relationshipId) ?? NO_MOVES;
  return { relationshipId, items, inUse: new Set(all.flatMap((i) => (i.checked ? [i.checked.key] : []))), moves, isCut: !!found?.isCut };
}

/**
 * Mark things as checked, as they are now (an edit of the model, for `ctx.edit`): the marks go on the consumer's relationship, each in the
 * place of the one it was compared with, and the acknowledgement of a finding that a mark answers goes. So do the marks of contracts that
 * are not in the model any more, unless something is still compared with them, or the run did not look at everything. `by` and `date`
 * are the server's.
 */
export function markChecked(idx: Index, { relationshipId, items, inUse, moves, isCut }: MarkPlan, { by, date }: { by?: string | null; date: string }): void {
  const r = idx.relationships.get(relationshipId);
  if (!r) throw new ModelError("That relationship is not in the model any more.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ModelError("A mark needs a date (YYYY-MM-DD).");
  const [problem] = markProblems(r.properties?.[CONTRACT_SEEN_KEY]);
  if (problem !== undefined) throw new ModelError(`What was checked of the contracts of "${lineName(idx, r)}" cannot be used: ${problem} Fix ${CONTRACT_SEEN_KEY} there in workspace.json first.`);

  const marks = new Map(storedMarks(r).map((m) => [keyOn(r.id, m), m]));
  const isNew = new Set<string>();
  for (const { of, now, was } of items) {
    const key = contractKey(of);
    const { kind, file, pointer, direction, line } = of;
    // What a newer dp keeps in a mark stays, as it does in an acknowledgement.
    const before = marks.get(key);
    if (was !== null) marks.delete(was);
    marks.delete(key);
    if (!now) continue;
    const { fields: _fields, cut: _cut, by: _by, ...kept } = before ?? ({} as Partial<StoredMark>);
    marks.set(key, { ...kept, kind, file, pointer: pointer || undefined, direction, line, ...now, ...(by ? { by: cleanAttacher(by) } : {}), date });
    isNew.add(key);
  }
  // What else was checked in a file that moved is of the new one from now on, and the rest waits for its file.
  const files = new Set(items.map((i) => placeOf(i.of)));
  const waits = new Set<string>();
  for (const [key, m] of [...marks]) {
    const file = m.file === undefined ? undefined : moves.get(placeOf(m));
    if (file === undefined) continue;
    const now = { ...m, file };
    if (!files.has(placeOf(now))) {
      waits.add(key);
      continue;
    }
    marks.delete(key);
    if (![...marks.values()].some((x) => x.file === file && isSameWithin(x, now))) marks.set(contractKey(now), now);
  }
  const contracts = [...idx.relationships.values()].flatMap((x) => (x.properties?.[CONTRACT_KEY] ? storedContracts(x).map((ref) => ({ on: x.id, ref })) : []));
  if (!isCut) for (const [key, m] of [...marks]) if (!inUse.has(key) && !isNew.has(key) && !waits.has(key) && !contracts.some(({ on, ref }) => coversMark(ref, on, m, r.id))) marks.delete(key);
  // Nothing is compared with these now, and nobody could take them away to make room.
  if (!isCut && marks.size > CONTRACT_MARKS_MAX) for (const key of [...marks.keys()]) if (!inUse.has(key) && !isNew.has(key)) marks.delete(key);
  if (marks.size > CONTRACT_MARKS_MAX) throw new ModelError(`One relationship holds at most ${CONTRACT_MARKS_MAX} things that were checked. "${lineName(idx, r)}" would have ${marks.size}.`);
  writeMarks(r, [...marks.values()]);

  const answered = new Set(items.flatMap((i) => i.findings));
  const acks = readAcks(r);
  // A stored value that cannot be read whole is left as it is: the acknowledgement is stale then, and dp says so.
  if (acks.some((a) => answered.has(a.finding)) && !ackProblems(r.properties?.[ACKS_KEY]).length) {
    writeAcks(
      r,
      acks.filter((a) => !answered.has(a.finding)),
    );
  }
}

// ------------------------------------------------------------------ for the home page

/** The size and the time of each of these contract files (`contractFilesIn`), for what is remembered of the checks of a model. The files are not opened. */
export function contractStamp(files: readonly string[], code: CodePlace): string {
  const root = files.length ? realCodeRoot(code) : null;
  if (root === null) return "";
  return files
    .map((file) => {
      try {
        const { size, mtimeMs } = fs.statSync(path.join(root, file));
        return `${file}:${size}:${mtimeMs}`;
      } catch {
        return `${file}:`; // the checks say why it cannot be read
      }
    })
    .join(",");
}

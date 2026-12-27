/**
 * The contracts of one version of a model (Wave 13): for each contract, everybody who uses what it describes and what it is to them
 * now, held against what was marked as checked. The one engine: the findings (contractFindings.ts), `GET /api/contracts`, `dp contracts`
 * and a mark all go by what `contractsOf` finds. Who uses a contract is impact.ts, what a text says contractShape.ts, which files dp
 * may read contractReader.ts, and what is stored contractData.ts.
 *
 * - **An item** is one operation, message or schema as one consumer's relationship sees it. Its ID is that of what it is of
 *   (`contractId`), so it is the same on every run and in every version; on one relationship an ID stands for one thing.
 * - **What it was** is the mark of the same thing. Where there is none, one of the same place in a file that no contract about this
 *   relationship names any more stands in: a file that was moved, so a break made together with the move is still found.
 * - **An operation that is gone** is known from a mark: the endpoints of the relationship still name it, and the file does not have it any
 *   more. Without a mark an endpoint that names nothing in the file is a mistake on the contract's own relationship, and nothing on
 *   another one, whose endpoint can be of another file.
 * - A mark that was made from another form of the fingerprint (another version of dp) says that somebody checked it, and not what it was.
 *
 * Marks are read from the whole model, with what a person may not see beside it (`hides`): the model they see has no mark whose contract
 * they cannot see, and none that stands in.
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
  markProblems,
  storedContracts,
  storedMarks,
  writeMarks,
  type ContractIdentity,
  type StoredMark,
} from "./contractData.js";
import { ContractReader, ContractText, type ContractCode, type ContractMemo, type Difference, type NoLook, type Seen } from "./contractReader.js";
import { SHAPE_VERSION, type ContractOperation } from "./contractShape.js";
import { operationsFor } from "./endpoints.js";
import type { ComputedFindings } from "./findingChecks.js";
import { lineName, type FindingKey, type Hides } from "./findings.js";
import { endpointsOf, endpointWords, ImpactIndex, type ContractImpact, type ContractUser } from "./impact.js";
import { EXAMPLE_KEY, ModelError, type Index } from "./modelEdits.js";
import { nameIn, type AccessFacts, type OrProblem } from "./rules/context.js";
import { cleanAttacher, str, terminalLine, withRealpathMemo } from "./util.js";
import { contractChangesText, fieldsApartText, firstOf, operationWords, REFERS_ELSEWHERE } from "../shared/contractText.js";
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
}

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
    return {
      contracts: new Engine(index, reader, facts, hides ?? null).run(),
      notChecked: files.length && reader.closed !== null ? `Contract files were not checked: ${reader.closed}` : null,
      hides: hides ?? null,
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
/** A text of a file or the model as a sentence shows it. */
function inWords(text: string): string {
  const line = terminalLine(text).trim();
  return line.length > WORDS_MAX ? `${line.slice(0, WORDS_MAX)}…` : line;
}

const ELSEWHERE = "in another file, which dp does not follow";

type User = Pick<ContractUser, "relationshipId" | "elementId">;
/** What an item is now. */
type Now = { look: Seen; text: ContractText } | { gone: true } | { no: NoLook; finding: FindingKey | null };

class Engine {
  private readonly impact: ImpactIndex;
  private impacts: readonly ContractImpact[] = [];
  private readonly marks = new Map<string, Map<string, StoredMark>>();
  private readonly moved = new Map<string, CheckedAs[]>();
  /** By relationship, the files of the contracts about it. */
  private about: Map<string, Set<string>> | null = null;

  constructor(
    private readonly idx: Index,
    private readonly reader: ContractReader,
    facts: () => AccessFacts,
    hides: Hides | null,
  ) {
    this.impact = new ImpactIndex(idx, reader.operations, facts, hides ? (line) => hides.any([line]) : undefined);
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
    if (!marks) this.marks.set(line, (marks = new Map(storedMarks(this.idx.relationships.get(line)).map((m) => [keyOn(line, m), m]))));
    return marks;
  }

  /** The marks of a relationship that can stand in for another one, the newest first: those of a file that no contract about it names. */
  private movedOn(line: string): CheckedAs[] {
    const known = this.moved.get(line);
    if (known) return known;
    const marks = [...this.marksOn(line)].filter(([, m]) => m.file !== undefined);
    const files = marks.length ? this.filesAbout().get(line) : undefined;
    const moved = marks
      .filter(([, m]) => !files?.has(m.file!))
      .sort(([a, x], [b, y]) => (x.date === y.date ? (a < b ? -1 : 1) : x.date < y.date ? 1 : -1))
      .map(([key, mark]) => ({ mark, key, isMoved: true }));
    this.moved.set(line, moved);
    return moved;
  }

  private filesAbout(): Map<string, Set<string>> {
    if (this.about) return this.about;
    const about = new Map<string, Set<string>>();
    for (const { relationshipId, ref, users, unmatched, cannotTell } of this.impacts) {
      if (ref.file === undefined) continue;
      for (const id of [relationshipId, ...users.map((u) => u.relationshipId), ...unmatched.map((u) => u.relationshipId), ...cannotTell]) {
        const files = about.get(id);
        if (files) files.add(ref.file);
        else about.set(id, new Set([ref.file]));
      }
    }
    return (this.about = about);
  }

  /** What something was when somebody checked it on this relationship. */
  private checkedAs(line: string, of: ContractIdentity): CheckedAs | null {
    const marks = this.marksOn(line);
    if (!marks.size) return null;
    const key = contractKey(of);
    const mark = marks.get(key);
    if (mark) return { mark, key, isMoved: false };
    if (of.file === undefined) return null;
    return this.movedOn(line).find(({ mark: m }) => m.kind === of.kind && (m.pointer ?? "") === (of.pointer ?? "") && m.direction === of.direction) ?? null;
  }

  /** The operations of an OpenAPI contract that somebody checked on this relationship, by their pointers, whatever is in the file now. */
  private pointersChecked(line: string, ref: ContractRef): string[] {
    const marks = this.marksOn(line);
    if (!marks.size) return [];
    const all = [...[...marks.values()].filter((m) => m.file === ref.file), ...this.movedOn(line).map((m) => m.mark)];
    return all.flatMap((m) => (m.pointer && m.direction === ref.direction && coversMark(ref, line, { ...m, file: ref.file }, line) ? [m.pointer] : []));
  }

  // ---------------------------------------------------------------- items

  private item(out: FoundContract, of: FoundItem["of"], what: string, { relationshipId, elementId }: User, now: Now): void {
    const checked = this.checkedAs(relationshipId, of);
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
    const known = out.problems.find((p) => p.finding?.facts[4] === part);
    if (known) {
      known.lines.push(...lines);
      return known.finding;
    }
    const { relationshipId, ref } = out;
    const facts = [ref.kind, ref.file ?? "", ref.pointer ?? "", ref.direction ?? "", part];
    const finding: FindingKey | null = state === "unreadable" ? { rule: "contract/unreadable", target: { type: "relationship", id: relationshipId }, facts } : null;
    out.problems.push({ state, text: ref.file === undefined ? why : `${ref.file}: ${why}`, finding, lines });
    return finding;
  }

  /** A JSON Schema or a sample: one thing, the same for everybody who uses it. */
  private ofSchema({ relationshipId, ref, users }: ContractImpact, out: FoundContract): void {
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
    const place = inWords([ref.file, ref.pointer].filter(Boolean).join(" ")) || "the example data";
    for (const u of users) {
      const names = u.data.length ? u.data : u.endpoints.map(endpointWords);
      this.item(out, of, names.length ? inWords(firstOf(names, NAMES_SHOWN, ", ")) : place, u, now);
    }
  }

  private ofOpenApi(impact: ContractImpact, out: FoundContract): void {
    const { ref, users, unmatched } = impact;
    const ofPointer = (pointer: string): FoundItem["of"] => ({ kind: ref.kind, file: ref.file, pointer, direction: ref.direction });
    const file = this.reader.at(ref.file!);
    const api = file instanceof ContractText ? file.operations() : file;
    if ("state" in api || !(file instanceof ContractText)) {
      this.ofClosedApi(impact, out, "state" in api ? api : { state: "unreadable", why: "it cannot be read" });
      return;
    }

    const has = new Set(api.operations.map((op) => op.pointer));
    /** An operation that is not in the file: gone when somebody checked it, else a mistake, or in another file. */
    const missing = (op: ContractOperation, u: User): void => {
      const [of, what] = [ofPointer(op.pointer), inWords(endpointWords(op))];
      const isElsewhere = api.pathsElsewhere.includes(op.path);
      if (!isElsewhere && this.checkedAs(u.relationshipId, of)) {
        this.item(out, of, what, u, { gone: true });
        return;
      }
      const no: NoLook = { state: "unreadable", why: isElsewhere ? `${what} is ${ELSEWHERE}` : `it has no operation for ${what}` };
      this.item(out, of, what, u, { no, finding: this.problem(out, op.pointer, no, u.relationshipId) });
    };
    for (const u of users) {
      for (const op of u.operations) {
        if (!has.has(op.pointer)) {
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

    // What somebody checked, what the endpoints still name, and what is not in the file any more.
    const bases = [...new Set(api.operations.flatMap((op) => op.bases))];
    const lines = new Map([...users, ...unmatched].map((u) => [u.relationshipId, u]));
    const checked = new Map<string, Set<string>>();
    const gone = new Map<string, ContractOperation>();
    for (const line of lines.keys()) {
      const pointers = this.pointersChecked(line, ref).filter((p) => !has.has(p));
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
    for (const e of own?.endpoints ?? []) {
      const words = endpointWords(e);
      const shown = inWords(words);
      if (!settled.has(words)) this.problem(out, words, { state: "unreadable", why: inOther(e).length ? `${shown} is ${ELSEWHERE}` : `it has no operation for ${shown}` });
    }
  }

  /** An OpenAPI contract whose file dp cannot read or may not: what somebody uses is only known where a pointer or a mark says it. */
  private ofClosedApi({ ref, users, cannotTell }: ContractImpact, out: FoundContract, no: NoLook): void {
    const finding = this.problem(out, "", no);
    const lines = new Map<string, User & { pointers: string[] }>();
    for (const u of users) lines.set(u.relationshipId, { ...u, pointers: u.operations.map((op) => op.pointer) });
    for (const id of cannotTell) if (!lines.has(id)) lines.set(id, { relationshipId: id, elementId: this.idx.relationships.get(id)!.sourceId, pointers: [] });
    for (const u of lines.values()) {
      for (const pointer of new Set([...u.pointers, ...this.pointersChecked(u.relationshipId, ref)])) {
        this.item(out, { kind: ref.kind, file: ref.file, pointer, direction: ref.direction }, inWords(operationWords(pointer) ?? pointer), u, { no, finding });
      }
    }
  }
}

/** The operation that a pointer of a mark names; null when it names none. */
function operationAt(pointer: string, bases: string[]): ContractOperation | null {
  const words = operationWords(pointer) ?? "";
  const space = words.indexOf(" ");
  return space < 0 ? null : { method: words.slice(0, space), path: words.slice(space + 1), pointer, bases };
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
export const problemText = ({ ref }: Pick<FoundContract, "ref">, { text }: Pick<FoundProblem, "text">): string =>
  `${ref.file === undefined ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text}.`;

/** What an item is, as sentences. */
export function itemText(item: FoundItem): string {
  const { state, checked, why, of, changes } = item;
  const about = of.file === undefined ? why : `${of.file}: ${why}`;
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
        changes: i.changes,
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
}

/** What a person marks is not what they were shown: the contract changed since, or is not there any more. */
export class ContractMoved extends ModelError {}

/**
 * What a person marks as checked on one relationship, as it is now. `asked`: the items by ID, each with the fingerprint they were shown.
 * Throws `ContractMoved` when one is not that any more, or is not there for this person, and `ModelError` for one that dp cannot look at.
 */
export function markPlan(found: ContractsFound | null, relationshipId: string, asked: readonly { id: string; hash: string | null }[]): MarkPlan {
  const here = found ? seenOf(found).flatMap((c) => c.items.filter((i) => i.relationshipId === relationshipId)) : [];
  const items = asked.map(({ id, hash }): ItemToMark => {
    const item = here.find((i) => i.id === id);
    if (!item) throw new ContractMoved("That contract is not here any more. Look at the list again.");
    if (item.state === "unreadable" || item.state === "not-checked") throw new ModelError(`${item.what} cannot be marked as checked. ${itemText(item)}`);
    if (item.hash !== hash) throw new ContractMoved(`${item.what} changed since you looked at it. Look at it again, then mark it as checked.`);
    const answered = [item.finding, keyOf(item, "unchecked")].flatMap((k) => (k ? [idOf(k)] : []));
    const rest = { of: item.of, was: item.checked?.key ?? null, findings: [...new Set(answered)] };
    if (item.hash === GONE) return { ...rest, now: null };
    const shape = item.text?.shape(item.of);
    if (!shape || "state" in shape) throw new ModelError(`${item.what} cannot be marked as checked: dp cannot read it.`);
    return { ...rest, now: { hash: shape.hash, fields: shape.fields, ...(shape.cut && { cut: true as const }) } };
  });
  const inUse = found?.contracts.flatMap((c) => c.items.flatMap((i) => (i.relationshipId === relationshipId && i.checked ? [i.checked.key] : []))) ?? [];
  return { relationshipId, items, inUse: new Set(inUse) };
}

/**
 * Mark things as checked, as they are now (an edit of the model, for `ctx.edit`): the marks go on the consumer's relationship, each in the
 * place of the one it was compared with, and the acknowledgement of a finding that a mark answers goes. So do the marks of contracts that
 * are not in the model any more, unless something is still compared with them. `by` and `date` are the server's.
 */
export function markChecked(idx: Index, { relationshipId, items, inUse }: MarkPlan, { by, date }: { by?: string | null; date: string }): void {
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
  const contracts = [...idx.relationships.values()].flatMap((x) => (x.properties?.[CONTRACT_KEY] ? storedContracts(x).map((ref) => ({ on: x.id, ref })) : []));
  for (const [key, m] of [...marks]) if (!inUse.has(key) && !isNew.has(key) && !contracts.some(({ on, ref }) => coversMark(ref, on, m, r.id))) marks.delete(key);
  // Nothing is compared with these now, and nobody could take them away to make room.
  if (marks.size > CONTRACT_MARKS_MAX) for (const key of [...marks.keys()]) if (!inUse.has(key) && !isNew.has(key)) marks.delete(key);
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

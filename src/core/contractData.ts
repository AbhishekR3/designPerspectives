/**
 * Contracts of relationships as stored data (Wave 13), two JSON lists in the properties of a relationship:
 *   - `dp.contract` (`ContractRef`): the files that say what travels along it, in the order given;
 *   - `dp.contract.seen` (`ContractMark`): on the consumer's relationship, what one operation, message or schema was when a person
 *     marked it as checked.
 * This module reads, writes and checks them. The edits are elsewhere: `updateRelationship` in modelEdits.ts for the contracts
 * (a request never sets a mark), contracts.ts for the marks. What a contract file says is contractShape.ts and contracts.ts.
 *
 * The identity of a contract and of a mark (`contractKey`) is its kind, file, pointer and direction, and for a mark of a sample
 * without a file also the relationship whose `dp.example` it is (`line`). That one is an ID, so it follows a change of IDs
 * (`renameMarkLines`, called by `rewriteIds` in modelEdits.ts). An empty pointer and none are the same: the whole file.
 *
 * Reading is tolerant, so a value edited by hand never breaks a check: what cannot be used is left out here and told by
 * `contractProblems` and `markProblems`. An entry of a kind that this dp does not know (a newer dp wrote it) is no problem: it is
 * read with what it says of itself, and kept as it is. Fields dp does not know are kept too. Writing the same list gives the same
 * bytes: fixed fields first, the fields of a mark sorted, the marks in the order of their identity.
 *
 * This module imports only util.ts, endpoints.ts (pure) and shared types, so modelEdits.ts, modelUnits.ts, workspace.ts and validate.ts can all use
 * it without an import cycle.
 */

import { inlineJson, isObj, ONE_LINE_BAD, sha1, type Obj } from "./util.js";
import { operationOfPointer } from "../shared/contractText.js";
import {
  CONTRACT_DIRECTIONS,
  CONTRACT_FIELD_PATH_MAX,
  CONTRACT_FIELDS_MAX,
  CONTRACT_KINDS,
  CONTRACT_MARKS_MAX,
  CONTRACT_POINTER_MAX,
  CONTRACTS_MAX,
  type ContractDirection,
  type ContractFields,
  type ContractKind,
  type ContractMark,
  type ContractRef,
} from "../shared/types.js";

export const CONTRACT_KEY = "dp.contract";
export const CONTRACT_SEEN_KEY = "dp.contract.seen";

/** An object that keeps `dp.*` properties: here a relationship. */
type Holder = { properties?: Record<string, string> | null };

/** A stored mark, with any fields dp does not know kept as they are. */
export type StoredMark = ContractMark & Obj;

// ------------------------------------------------------------------ the identity

/** What a contract, or a mark, is of. */
export interface ContractIdentity {
  kind: string;
  file?: string;
  pointer?: string;
  direction?: string;
  /** Only for a mark of a sample without a file: the relationship whose `dp.example` it is. */
  line?: string;
}

/** The identity as one text: the same for a contract and the mark of the same thing, and different for any two that are not. */
export const contractKey = (ref: ContractIdentity): string => JSON.stringify([ref.kind, ref.file ?? "", ref.pointer ?? "", ref.direction ?? "", ref.line ?? ""]);

/** The identity as a short ID: 16 hex characters. */
export const contractId = (ref: ContractIdentity): string => sha1(contractKey(ref)).slice(0, 16);

/** What a pointer leads to, as one text to look it up by: of an operation of an OpenAPI file without the names of the parameters of its path. Any other pointer is itself. Two with the same text need not be the same thing (`isSamePlace`). */
export function pointerKey(kind: string, pointer = ""): string {
  const operation = kind === "openapi" ? operationOfPointer(pointer) : null;
  return operation ? `${operation.method} ${operation.path.replace(/\{[^{}]*\}/g, "{}")}` : pointer;
}

/**
 * Whether two pointers lead to the same thing. An operation of an OpenAPI file is the same whatever the parameters of its path are called,
 * for no call sends their names; but not when a name stands at another place: "/convert/{from}/{to}" and "/convert/{to}/{from}" ask for
 * the opposite. Everything else of the path counts as it is written, a "/" at the end too.
 */
export function isSamePlace(kind: string, a = "", b = ""): boolean {
  if (a === b) return true;
  if (kind !== "openapi" || pointerKey(kind, a) !== pointerKey(kind, b)) return false;
  const [x, y] = [a, b].map((pointer) => [...pointer.matchAll(/\{([^{}]*)\}/g)].map(([, name]) => name!)) as [string[], string[]];
  const at = new Map(y.map((name, i) => [name, i]));
  return x.every((name, i) => !at.has(name) || y[i] === name);
}

/** The key of a mark as a unit of the model (modelUnits.ts). */
export const markKey = (relationship: string, mark: ContractIdentity): string => `seen:${relationship}:${contractId(mark)}`;

/** Whether this dp reads contracts of this kind. */
export const isContractKind = (kind: unknown): kind is ContractKind => (CONTRACT_KINDS as readonly unknown[]).includes(kind);

const isDirection = (v: unknown): v is ContractDirection => (CONTRACT_DIRECTIONS as readonly unknown[]).includes(v);
const none = (v: unknown): v is null | undefined => v === undefined || v === null;

// ------------------------------------------------------------------ one contract

/** The longest kind that is read, and the longest path of a file. */
const KIND_MAX = 60;
const FILE_MAX = 1000;

/** Why a contract cannot name this file (words that follow the file's name), or null. Only the text is looked at. A name that starts with a dot is refused anywhere, whatever dp may read of the kind, so a contract says the same on every computer. */
export function contractFileProblem(file: string): string | null {
  if (file.length > FILE_MAX) return `is longer than ${FILE_MAX} characters`;
  // A line break would make fake lines in dp check's output, and a terminal acts on other control characters.
  if (ONE_LINE_BAD.test(file)) return "holds a line break, another control character or a character that changes the direction of text";
  const parts = file.split("/");
  if (/^[A-Za-z]:/.test(file) || file.includes("\\") || parts.some((p) => p === "" || p === "." || p === ".." || p.trim() === ""))
    return "is not a path inside the code folder, such as api/openapi.json";
  if (parts.some((p) => p.startsWith("."))) return "has a name that starts with a dot, which no contract can be in";
  return null;
}

/** Why a JSON pointer cannot be used (words that follow "its pointer"), or null. */
export function contractPointerProblem(pointer: string): string | null {
  if (pointer !== "" && !pointer.startsWith("/")) return 'does not start with "/"';
  if (pointer.length > CONTRACT_POINTER_MAX) return `is longer than ${CONTRACT_POINTER_MAX} characters`;
  if (ONE_LINE_BAD.test(pointer)) return "holds a line break, another control character or a character that changes the direction of text";
  return null;
}

const listed = (words: readonly string[]): string => `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;

/**
 * What is wrong with one contract, given as a sentence that starts with `it` ("Contract 1", "This contract"), or null. The one set
 * of rules for a contract of a kind dp knows: what `storedContracts` reads, `updateRelationship` takes and `dp check` reports. For a
 * kind it does not know it asks only for the kind.
 */
export function contractProblem(v: unknown, it: string): string | null {
  if (!isObj(v)) return `${it} is not an object.`;
  if (typeof v.kind !== "string" || !v.kind.trim() || v.kind.length > KIND_MAX || ONE_LINE_BAD.test(v.kind)) return `${it} does not say its kind: ${listed(CONTRACT_KINDS)}.`;
  if (!isContractKind(v.kind)) return null;
  if (none(v.file)) {
    if (v.kind !== "sample") return `${it} names no file.`;
  } else {
    if (typeof v.file !== "string" || !v.file) return `${it} names no file: its "file" is not text.`;
    const bad = contractFileProblem(v.file);
    if (bad) return ONE_LINE_BAD.test(v.file) || v.file.length > FILE_MAX ? `The file of ${it.charAt(0).toLowerCase()}${it.slice(1)} ${bad}.` : `${it}: "${v.file}" ${bad}.`;
  }
  if (!none(v.pointer)) {
    if (typeof v.pointer !== "string") return `${it} has a pointer that is not text.`;
    const bad = contractPointerProblem(v.pointer);
    if (bad) return `${it} has a pointer that ${bad}.`;
    if (v.kind === "sample" && v.pointer) return `${it} has a pointer, and a sample takes none.`;
  }
  const may: readonly ContractDirection[] = v.kind === "openapi" ? ["response", "request"] : CONTRACT_DIRECTIONS;
  if (none(v.direction)) {
    if (v.kind === "jsonschema") return `${it} does not say what it describes: ${listed(may)}.`;
  } else if (!isDirection(v.direction) || !may.includes(v.direction)) return `${it} does not say what it describes in a way dP can read: ${listed(may)}.`;
  return null;
}

/** One stored entry as a contract, or null when it cannot be used. Of a kind dp does not know: what of it is as in the kinds dp knows. */
export function readContract(v: unknown): ContractRef | null {
  if (contractProblem(v, "It") !== null) return null;
  const o = v as Obj;
  const ref: ContractRef = { kind: o.kind as string };
  if (typeof o.file === "string" && contractFileProblem(o.file) === null) ref.file = o.file;
  if (typeof o.pointer === "string" && o.pointer && contractPointerProblem(o.pointer) === null) ref.pointer = o.pointer;
  if (isDirection(o.direction)) ref.direction = o.direction;
  return ref;
}

// ------------------------------------------------------------------ the list of contracts

/** The rows of a stored value as they are ([] when there is none), or why it cannot be read. */
function rowsOf(raw: string | null | undefined): { rows: unknown[] } | { problem: string } {
  if (raw === undefined || raw === null || raw === "") return { rows: [] };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { problem: "the value is not JSON" };
  }
  return Array.isArray(data) ? { rows: data } : { problem: "the value is not a list" };
}

/** The stored rows of a relationship's `dp.contract`, unusable ones included, or why the value cannot be read. */
export const contractRows = (r: Holder | null | undefined): { rows: unknown[] } | { problem: string } => rowsOf(r?.properties?.[CONTRACT_KEY]);

/** The contracts on a relationship, in stored order: at most CONTRACTS_MAX, each once, without the entries that cannot be used. An entry of a kind dp does not know is among them. */
export function storedContracts(r: Holder | null | undefined): ContractRef[] {
  const stored = contractRows(r);
  const out: ContractRef[] = [];
  const seen = new Set<string>();
  for (const v of "rows" in stored ? stored.rows : []) {
    if (out.length >= CONTRACTS_MAX) break;
    const ref = readContract(v);
    if (!ref) continue;
    const key = contractKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

/**
 * Every file that the stored contracts name, as it is written: also in an entry that cannot be used. For the question which files a
 * line holds (visibility.ts): there a name with a slip in it counts as well, as a code path does.
 */
export function contractFiles(r: Holder | null | undefined): string[] {
  const stored = contractRows(r);
  return "rows" in stored ? stored.rows.flatMap((v) => (isObj(v) && typeof v.file === "string" && v.file ? [v.file] : [])) : [];
}

/** Whether a contract on the relationship `on` is one that a mark on `marked` is of. A contract without a pointer is of every operation in its file, but of a JSON Schema it is the whole document; one without a direction is of both. */
export function coversMark(c: ContractRef, on: string, mark: ContractIdentity, marked: string): boolean {
  if (c.kind !== mark.kind || (c.file ?? "") !== (mark.file ?? "")) return false;
  if (c.direction !== undefined && c.direction !== mark.direction) return false;
  if ((c.pointer || c.kind === "jsonschema") && !isSamePlace(c.kind, c.pointer, mark.pointer)) return false;
  return mark.file !== undefined || c.kind !== "sample" || (mark.line ?? marked) === on;
}

/** What is wrong with a stored `dp.contract` value, in plain sentences (none when it is fine). An entry of a kind dp does not know is no problem here: the findings say that this dp cannot read it. */
export function contractProblems(raw: string | null | undefined): string[] {
  const stored = rowsOf(raw);
  if ("problem" in stored) return [`Its contracts (${CONTRACT_KEY}) cannot be read: ${stored.problem}.`];
  const out: string[] = [];
  if (stored.rows.length > CONTRACTS_MAX) out.push(`It has ${stored.rows.length} contracts; the limit is ${CONTRACTS_MAX}.`);
  const seen = new Set<string>();
  stored.rows.forEach((v, i) => {
    const bad = contractProblem(v, `Contract ${i + 1}`);
    if (bad) {
      out.push(bad);
      return;
    }
    const key = contractKey(readContract(v)!);
    // Two of an unknown kind may differ in something this dp cannot see.
    if (seen.has(key) && isContractKind((v as Obj).kind)) out.push(`Contract ${i + 1} is listed twice.`);
    seen.add(key);
  });
  return out;
}

/** Store the rows as given (cleaned by `updateRelationship`); an empty list removes the key, and an empty properties map. */
export function writeContracts(r: Holder, rows: readonly unknown[]): void {
  writeRows(r, CONTRACT_KEY, rows.length ? inlineJson(rows) : null);
}

function writeRows(h: Holder, key: string, text: string | null): void {
  const props = { ...(h.properties ?? {}) };
  if (text !== null) props[key] = text;
  else delete props[key];
  h.properties = Object.keys(props).length ? props : null;
}

// ------------------------------------------------------------------ marks

const MARK_FIELDS = ["kind", "file", "pointer", "direction", "line", "hash", "fields", "cut", "by", "date"];
const MARK_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** `<version of the form>:<the fingerprint>`; a newer dp may make the second part another way. */
const MARK_HASH = /^\d{1,4}:[^\s]{1,200}$/;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
// fromEntries defines each key, so a "__proto__" of a file edited by hand stays a key and never becomes the prototype.
const sorted = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => byText(a, b)));

/** The fields of a mark when they can be used (text by part and path), else null. */
function readFields(v: unknown): ContractFields | null {
  if (!isObj(v)) return null;
  for (const part of Object.values(v)) if (!isObj(part) || Object.values(part).some((t) => typeof t !== "string")) return null;
  return v as ContractFields;
}

/** The names of a mark that must be text on one line: they go into labels, and `dp diff` prints those. */
const MARK_NAMES = ["kind", "file", "pointer", "direction", "line"] as const;
const isName = (v: unknown): v is string => typeof v === "string" && !ONE_LINE_BAD.test(v);

/** One stored entry as a mark, or null when it cannot be used. Any other field with a value of the wrong kind is left out, so what the mark says of it is not known. */
function readMark(v: unknown): StoredMark | null {
  if (!isObj(v) || !v.kind || typeof v.hash !== "string" || !v.hash || typeof v.date !== "string") return null;
  if (MARK_NAMES.some((k) => !none(v[k]) && !isName(v[k]))) return null;
  const m = { ...v } as StoredMark;
  for (const k of ["file", "pointer", "direction", "line"] as const) if (!m[k]) delete m[k];
  if (m.fields !== undefined && !readFields(m.fields)) delete m.fields;
  if (m.cut !== undefined && m.cut !== true) delete m.cut;
  if (m.by !== undefined && (!isName(m.by) || !m.by.trim())) delete m.by;
  return m;
}

/** The marks on a relationship, in stored order. Tolerant: a value that is no list gives [], and entries that cannot be used and an identity named again are left out. */
export function storedMarks(r: Holder | null | undefined): StoredMark[] {
  const stored = rowsOf(r?.properties?.[CONTRACT_SEEN_KEY]);
  const out: StoredMark[] = [];
  const seen = new Set<string>();
  for (const v of "rows" in stored ? stored.rows : []) {
    const m = readMark(v);
    if (!m) continue;
    const key = contractKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

/** The longest text of a type that is compared: twice the longest dp writes, which names each of the eight types once. */
const TYPE_TEXT_MAX = 110;

/** The marks on a relationship to compare with, the first CONTRACT_MARKS_MAX of them: of one whose list of fields is longer than dp writes it, or its paths or types are, only the fingerprint counts. */
export function marksToCompare(r: Holder | null | undefined): StoredMark[] {
  return storedMarks(r)
    .slice(0, CONTRACT_MARKS_MAX)
    .map((m) => {
      const fields = Object.values(m.fields ?? {}).flatMap((part) => Object.entries(part));
      if (fields.length <= CONTRACT_FIELDS_MAX && fields.every(([path, type]) => path.length <= CONTRACT_FIELD_PATH_MAX && type.length <= TYPE_TEXT_MAX)) return m;
      const { fields: _, ...rest } = m;
      return { ...rest, cut: true } as StoredMark;
    });
}

/** The stored form of one mark: known fields first in a fixed order, its fields sorted, then unknown fields as they were. */
function markRow(m: StoredMark): Obj {
  const known: [string, unknown][] = [];
  for (const k of MARK_FIELDS) {
    const v = m[k];
    if (none(v) || v === "") continue;
    known.push([k, k === "fields" ? sorted(Object.fromEntries(Object.entries(m.fields!).map(([part, fields]) => [part, sorted(fields)]))) : v]);
  }
  return Object.fromEntries([...known, ...Object.entries(m).filter(([k, v]) => !MARK_FIELDS.includes(k) && v !== undefined)]);
}

/** The `dp.contract.seen` text for a list: sorted by identity, so the same marks give the same bytes in whatever order they came. */
export const marksText = (list: readonly StoredMark[]): string => inlineJson([...list].sort((a, b) => byText(contractKey(a), contractKey(b))).map(markRow));

/** Store the marks on the relationship; an empty list removes the key (and an empty properties map). */
export function writeMarks(r: Holder, list: readonly StoredMark[]): void {
  writeRows(r, CONTRACT_SEEN_KEY, list.length ? marksText(list) : null);
}

/** Whether the stored text is exactly what `writeMarks` writes for what `storedMarks` reads (so it can be split into units and put back byte for byte). */
export function marksStoredCanonically(r: Holder | null | undefined): boolean {
  const raw = r?.properties?.[CONTRACT_SEEN_KEY];
  return raw !== undefined && markProblems(raw).length === 0 && marksText(storedMarks(r)) === raw;
}

/** The newest marks of a list that is over the limit (two people who checked different things of one relationship): a mark that goes leaves its operation "not checked", which is safe. */
export function withinMarkLimit(list: readonly StoredMark[]): StoredMark[] {
  if (list.length <= CONTRACT_MARKS_MAX) return [...list];
  return [...list].sort((a, b) => byText(b.date, a.date) || byText(contractKey(a), contractKey(b))).slice(0, CONTRACT_MARKS_MAX);
}

/** What is wrong with a stored `dp.contract.seen` value, in plain sentences (none when it is fine). */
export function markProblems(raw: string | null | undefined): string[] {
  const stored = rowsOf(raw);
  if ("problem" in stored) return [`What was checked of its contracts (${CONTRACT_SEEN_KEY}) cannot be read: ${stored.problem}.`];
  const out: string[] = [];
  if (stored.rows.length > CONTRACT_MARKS_MAX) out.push(`It says of ${stored.rows.length} things that they were checked; the limit is ${CONTRACT_MARKS_MAX}.`);
  const seen = new Set<string>();
  stored.rows.forEach((v, i) => {
    const n = `Mark ${i + 1} of what was checked`;
    if (!isObj(v)) {
      out.push(`${n} is not an object.`);
      return;
    }
    const wrong = MARK_NAMES.find((k) => (none(v[k]) ? k === "kind" : !isName(v[k]) || (k === "kind" && !v.kind)));
    if (wrong) out.push(`${n} does not name a contract: its "${wrong}" is not text on one line.`);
    else {
      const key = contractKey(readIdentity(v));
      if (seen.has(key)) out.push(`${n} is of something that another one is of too.`);
      seen.add(key);
    }
    if (typeof v.hash !== "string" || !MARK_HASH.test(v.hash)) out.push(`${n} has no fingerprint dP can read.`);
    if (v.fields !== undefined) {
      const fields = readFields(v.fields);
      if (!fields) out.push(`${n} has fields that are not text by part and path.`);
      else {
        const paths = Object.values(fields).flatMap((part) => Object.keys(part));
        if (paths.length > CONTRACT_FIELDS_MAX) out.push(`${n} has ${paths.length} fields; the limit is ${CONTRACT_FIELDS_MAX}.`);
        if (paths.some((p) => p.length > CONTRACT_FIELD_PATH_MAX)) out.push(`${n} has a field whose path is longer than ${CONTRACT_FIELD_PATH_MAX} characters.`);
      }
    }
    if (v.cut !== undefined && v.cut !== true) out.push(`${n} has a "cut" that is not true.`);
    if (v.by !== undefined && (!isName(v.by) || !v.by.trim())) out.push(`${n} names who checked it with something that is not a name.`);
    if (typeof v.date !== "string" || !MARK_DATE.test(v.date)) out.push(`${n} has no usable date (YYYY-MM-DD).`);
  });
  return out;
}

function readIdentity(v: Obj): ContractIdentity {
  const text = (k: string): string | undefined => (typeof v[k] === "string" && v[k] ? (v[k] as string) : undefined);
  return { kind: text("kind") ?? "", file: text("file"), pointer: text("pointer"), direction: text("direction"), line: text("line") };
}

/** Whether the stored value can be read as a list, so that `renameMarkLines` finds every relationship it names. */
export const marksReadable = (raw: string | null | undefined): boolean => "rows" in rowsOf(raw);

/**
 * Give the relationships that marks name (`line`) their new IDs, old to new. Everything else of the value stays as it is, also
 * what this dp cannot use; a value that is no list is not touched. Returns whether anything changed.
 */
export function renameMarkLines(r: Holder, ids: ReadonlyMap<string, string>): boolean {
  const stored = rowsOf(r.properties?.[CONTRACT_SEEN_KEY]);
  if (!("rows" in stored)) return false;
  let changed = false;
  const rows = stored.rows.map((v) => {
    const now = isObj(v) && typeof v.line === "string" ? ids.get(v.line) : undefined;
    if (now === undefined) return v;
    changed = true;
    return { ...(v as Obj), line: now };
  });
  if (!changed) return false;
  if (marksStoredCanonically(r)) writeMarks(r, rows as StoredMark[]);
  else writeRows(r, CONTRACT_SEEN_KEY, inlineJson(rows));
  return true;
}

/**
 * What a digest says (COD-13, Wave 22): a short description of the code of one container or component, computed from the files by fixed rules.
 * No LLM, no network, no disk: `digests.ts` reads the code and `digestStore.ts` keeps the files. Pure.
 *
 *   makeRecord(...)      the record of a part, from what was read of its files
 *   recordText(r)        its file: `<id>.json`, a fixed order of keys and one file or import per line, so that git can put two versions together
 *   parseRecord(text)    strict: whatever dp would not write is no digest
 *   digestMarkdown(v)    the same as text for people (`<id>.md`), and `digestLines(v)`, a short form whose lines have IDs, for a prompt
 *   mapMarkdown(m)       `MAP.md`, the whole system
 *
 * **The record holds only what is in the code.** Names, key code, what is inside a container and which part an imported file belongs to come from
 * the model at each look (`LivePart`), so a rename or a new pin makes no digest out of date.
 *
 * **The fingerprint** covers the format, the version of the patterns, the code paths, the files with their hashes, the number of other files
 * there, and the scan facts. It can be worked out again from the record alone, so a record that was changed by hand, or put together by git from
 * two others, does not fit its own. It does not cover the lists: where an import leads can change with a file of another part, which only the next
 * build finds.
 *
 * **Hashes are of the masked text**, never of the file's own: digests are committed, and with the hash of a file that holds a weak password anybody
 * could try passwords until the hash fits.
 */

import { createHash } from "node:crypto";
import { redactText, secretIn } from "../assistant/redact.js";
import { cleanRel } from "../core/codeFiles.js";
import { READER_VERSION } from "../core/codePatterns.js";
import type { DefinitionKind } from "../core/codePatterns.js";
import { languageName } from "../core/fileTypes.js";
import { LANGUAGE_PACKS } from "../core/languagePacks/index.js";
import { EXPLICIT_ID } from "../core/modelEdits.js";
import { isObj, ONE_LINE_BAD } from "../core/util.js";
import { andMore, BY_PATTERN, count, counted, LEVEL_LABEL, NOT_READ, othersText, unknownText, type NotReadWhy, type RecordProblem } from "../shared/digestWords.js";
import type { DigestLevel, KeyCodeEntry, UnknownFiles } from "../shared/types.js";
import { cmp, dirOf, TOP } from "./interviewGround.js";

export const DIGEST_SCHEMA = 1;

/**
 * How long the lists of a record can be. A record with more is none, so a dp that keeps more needs a new `DIGEST_SCHEMA`. The files are cut by
 * what their rows take too, because a record is read whole (`RECORD_MAX_BYTES`).
 */
export const DIGEST_LIMITS = {
  files: 5_000,
  fileBytes: 1_000_000,
  codePaths: 1_000,
  languages: 30,
  entryPoints: 20,
  facts: 60,
  imports: 200,
  definitions: 40,
  names: 15,
  notRead: 40,
  endings: 20,
} as const;
/** The size of a record. */
export const RECORD_MAX_BYTES = 2_000_000;

/** The longest texts a record holds: a path, an ID, a line of a scan fact, a name in the code, a reason. */
const PATH_CHARS = 1_000;
const ID_CHARS = 1_000;
const FACT_CHARS = 1_500;
const NAME_CHARS = 120;
const WHY_CHARS = 200;

/** A file: its path and the start of the hash of its masked text; or, for one dp did not read, its size and why. */
export type FileRow = readonly [path: string, hash: string] | readonly [path: string, hash: null, bytes: number, why: Exclude<NotReadWhy, "imports">];
export interface DigestFact {
  /** The ID of the fact in the scan. */
  id: string;
  path: string;
  /** Its path is a folder. */
  folder?: true;
  /** As every prompt has it (`factLine`). */
  line: string;
}
export interface DigestImport {
  /** The file that is imported, of another part or of none. */
  to: string;
  /** The import names the folder of `to`, such as a package. */
  folder?: true;
  /** How many files of the part import it, the first of them, and the line there. */
  n: number;
  from: string;
  line: number;
}
export type DigestName = readonly [name: string, kind: DefinitionKind, line: number];
export interface DigestDefinitions {
  path: string;
  names: readonly DigestName[];
  /** How many more names the file has. */
  more?: number;
}
export interface OtherFiles {
  docs: number;
  data: number;
  /** Tests, fixtures, samples and generated code. */
  late: number;
  /** Files of types that dp does not know, which it neither reads nor calls data. Not there when there are none. */
  unknown?: UnknownFiles;
}

export interface DigestRecord {
  schemaVersion: typeof DIGEST_SCHEMA;
  /** `READER_VERSION` of the dp that made it. */
  reader: number;
  id: string;
  level: DigestLevel;
  /** YYYY-MM-DD. */
  built: string;
  fingerprint: string;
  /** Over all facts of the part, also those that `facts` has no room for. */
  factsHash: string;
  /** The code paths it was made for that dp may open ("." is the whole code folder). */
  paths: readonly string[];
  /** The part's code files, in path order. */
  files: readonly FileRow[];
  /** Those of its code files that are not in `files`: too many, or with a name that dp does not write down. */
  rest: { files: number; hash: string } | null;
  others: OtherFiles;
  /** How many of its files are in which language (its ID). */
  languages: readonly (readonly [language: string, files: number])[];
  entryPoints: readonly { path: string; why: string }[];
  facts: readonly DigestFact[];
  imports: readonly DigestImport[];
  definitions: readonly DigestDefinitions[];
  notRead: readonly { path: string; why: NotReadWhy }[];
  /** How many entries each list has no room for, and how many are left out because they look like a secret or cannot stand in one line. */
  left: { entryPoints: number; facts: number; imports: number; definitions: number; notRead: number; odd: number };
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf-8").digest("hex");
export const recordHash = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** The hash of a file's masked text. */
export const textHash = (masked: string): string => sha256(masked).slice(0, 16);

// ------------------------------------------------------------------ names of files

/** `MAP.md` is not the digest of a part; on many disks a part called "map" would write over it. */
export const MAP_FILE = "MAP.md";
/** The name of the map in its mark. */
export const MAP_STEM = "map";

/** The name of the files of a part, without the ending: its ID, or a hash of one that is no plain name. Never made from what a file says. */
export const stemOf = (id: string): string => (EXPLICIT_ID.test(id) && id !== MAP_STEM ? id : `_${sha256(id).slice(0, 16)}`);

// ------------------------------------------------------------------ what may stand in a record

const oneLine = (v: unknown, max: number): v is string => typeof v === "string" && v !== "" && v.length <= max && !ONE_LINE_BAD.test(v);
const isPath = (v: unknown): v is string => oneLine(v, PATH_CHARS) && v !== TOP && cleanRel(v) === v;

/** Whether a record can name a file: one line, and nothing that looks like a secret. */
export const canName = (file: string): boolean => isPath(file) && secretIn(file) === null;

/** The entries a list has room for, without those that cannot stand in it. `texts`: what is written of one. */
function fitting<T>(all: readonly T[], max: number, texts: (x: T) => readonly string[], ok: (x: T) => boolean): { kept: T[]; left: number; odd: number } {
  const kept: T[] = [];
  let odd = 0;
  let at = 0;
  for (; at < all.length && kept.length < max; at++) {
    const x = all[at]!;
    if (ok(x) && secretIn(texts(x).join("\n")) === null) kept.push(x);
    else odd++;
  }
  const left = all.length - at;
  if (secretIn(kept.flatMap(texts).join("\n")) === null) return { kept, left, odd };
  // Harmless texts can look like a secret together. That is rare and the lists are short: the ones that make them look so are found one by one.
  const plain: T[] = [];
  for (const x of kept) if (secretIn([...plain, x].flatMap(texts).join("\n")) === null) plain.push(x);
  return { kept: plain, left, odd: odd + kept.length - plain.length };
}

// ------------------------------------------------------------------ what lies beside the code

const ENDING = /^\.(?=[0-9_+-]*[a-z])[a-z0-9_+-]{1,12}$/;
/** For `othersOf`: a file of an unknown type whose ending is not named. */
const NO_ENDING = ".";
const byNumber = (a: readonly [string, number], b: readonly [string, number]): number => b[1] - a[1] || cmp(a[0], b[0]);

/** The numbers of the other files, from how many there are of each kind: "docs", "data", "late", or the ending of a type dp does not know. */
export function othersOf(kinds: ReadonlyMap<string, number>): OtherFiles {
  const of = (kind: string): number => kinds.get(kind) ?? 0;
  const unknown = [...kinds].filter(([kind]) => kind.startsWith("."));
  const files = unknown.reduce((n, [, m]) => n + m, 0);
  const endings = unknown
    .filter(([ending]) => ENDING.test(ending))
    .sort(byNumber)
    .slice(0, DIGEST_LIMITS.endings);
  return { docs: of("docs"), data: of("data"), late: of("late"), ...(files ? { unknown: { files, endings } } : {}) };
}

/** Those of several records together. */
function othersTogether(all: readonly OtherFiles[]): OtherFiles {
  const kinds = new Map<string, number>();
  const add = (kind: string, n: number): void => void kinds.set(kind, (kinds.get(kind) ?? 0) + n);
  for (const o of all) {
    for (const kind of ["docs", "data", "late"] as const) add(kind, o[kind]);
    if (!o.unknown) continue;
    for (const [ending, n] of o.unknown.endings) add(ending, n);
    add(NO_ENDING, o.unknown.files - o.unknown.endings.reduce((n, [, m]) => n + m, 0));
  }
  return othersOf(kinds);
}

export const othersCount = (o: OtherFiles): number => o.docs + o.data + o.late + (o.unknown?.files ?? 0);

// ------------------------------------------------------------------ files and the fingerprint

/** The rows a record names, and those it only counts. `rows` in path order. The same rows are always split the same way. */
export function splitRows(rows: readonly FileRow[]): Pick<DigestRecord, "files" | "rest"> {
  const files: FileRow[] = [];
  const rest: FileRow[] = [];
  let bytes = 0;
  let full = false;
  for (const row of rows) {
    if (!full && canName(row[0])) {
      bytes += Buffer.byteLength(row[0], "utf-8") + 40;
      full = files.length >= DIGEST_LIMITS.files || bytes > DIGEST_LIMITS.fileBytes;
      if (!full) {
        files.push(row);
        continue;
      }
    }
    rest.push(row);
  }
  return { files, rest: rest.length ? { files: rest.length, hash: sha256(JSON.stringify(rest)) } : null };
}

export const factsHash = (facts: readonly DigestFact[]): string => sha256(JSON.stringify(facts.map((f) => [f.id, f.path, !!f.folder, f.line])));

export type Fingerprinted = Pick<DigestRecord, "reader" | "paths" | "files" | "rest" | "others" | "factsHash">;
export function fingerprintOf({ others: o, ...r }: Fingerprinted): string {
  const others = [o.docs, o.data, o.late, ...(o.unknown ? [o.unknown.files, o.unknown.endings] : [])];
  return sha256(JSON.stringify([DIGEST_SCHEMA, r.reader, r.paths, r.files, r.rest && [r.rest.files, r.rest.hash], others, r.factsHash]));
}

/** Of a container: over its own fingerprint and those of the parts inside, each with its ID. */
export const joinedFingerprint = (parts: readonly { id: string; fingerprint: string }[]): string =>
  sha256(JSON.stringify([DIGEST_SCHEMA, ...[...parts].sort((a, b) => cmp(a.id, b.id)).map((p) => [p.id, p.fingerprint])]));

/** How the files of a part differ from those of its record. `rows`: all of them now, in path order; null for one whose text was not looked at. */
export function compareFiles(
  r: Pick<DigestRecord, "files" | "rest">,
  rows: readonly (readonly [path: string, row: FileRow | null])[],
): { changed: string[]; added: string[]; gone: string[]; unnamed: boolean; counted: boolean } {
  const had = new Map(r.files.map((row) => [row[0], row]));
  const now = new Map(rows);
  const known = rows.flatMap(([, row]) => (row ? [row] : []));
  const counted = known.length === rows.length;
  /** Behind the last file that is named, a file can be one of those that were only counted. */
  const last = r.files.at(-1)?.[0] ?? "";
  const [changed, added]: [string[], string[]] = [[], []];
  let unnamed = false;
  for (const [path, row] of rows) {
    const before = had.get(path);
    if (before) {
      if (row && JSON.stringify(before) !== JSON.stringify(row)) changed.push(path);
    } else if (canName(path) && (!r.rest || path < last)) added.push(path);
  }
  if (counted) {
    const split = splitRows(known);
    const told = new Set(added);
    // One that the record does not name, behind the last that it does: it can be new, or one of those that were only counted.
    unnamed = split.rest?.hash !== r.rest?.hash || split.files.some(([path]) => !had.has(path) && !told.has(path));
  }
  return { changed, added, gone: r.files.flatMap(([path]) => (now.has(path) ? [] : [path])), unnamed, counted };
}

// ------------------------------------------------------------------ making a record

/** What was found in one file. */
export interface FileFinds {
  language: string | null;
  /** Why it looks like an entry point, or null. */
  entry: string | null;
  /** The first of its definitions (`namesOf`), and how many more it has. */
  names: readonly DigestName[];
  more: number;
}

/** The names a record keeps of a file, in the order of the text: a class or a function says more than another method of one. */
export function namesOf(all: readonly { name: string; kind: DefinitionKind; line: number }[]): Pick<FileFinds, "names" | "more"> {
  const once = new Map<string, DigestName>();
  let long = 0;
  for (const d of all) {
    const key = `${d.kind} ${d.name}`;
    if (d.name.length > NAME_CHARS) long++;
    else if (!once.has(key)) once.set(key, [d.name, d.kind, d.line]);
  }
  const names = [...once.values()];
  const kept = [...names.filter(([, kind]) => kind !== "method"), ...names.filter(([, kind]) => kind === "method")].slice(0, DIGEST_LIMITS.names);
  return { names: kept.sort((a, b) => a[2] - b[2] || cmp(a[0], b[0])), more: names.length - kept.length + long };
}

/** One import of a file of the part, as the reader found it. */
export interface PartImport {
  from: string;
  to: string;
  line: number;
  folder?: true;
}

export interface RecordInput {
  id: string;
  level: DigestLevel;
  built: string;
  paths: readonly string[];
  /** All its code files, in path order. */
  rows: readonly FileRow[];
  others: OtherFiles;
  /** All facts of the part. */
  facts: readonly DigestFact[];
  finds: ReadonlyMap<string, FileFinds>;
  /** The imports that lead out of the part, and how many of its own files import each of its files. */
  outside: readonly PartImport[];
  within: ReadonlyMap<string, number>;
  /** The files whose imports were not all read. */
  partly: readonly string[];
}

/** The same input gives the same record, in whatever order the files were read. */
export function makeRecord(i: RecordInput): DigestRecord {
  const { files, rest } = splitRows(i.rows);
  const languages = new Map<string, number>();
  for (const [path] of i.rows) {
    const id = i.finds.get(path)?.language;
    if (id) languages.set(id, (languages.get(id) ?? 0) + 1);
  }
  const imported = (path: string): number => i.within.get(path) ?? 0;
  const byUse = (a: string, b: string): number => imported(b) - imported(a) || cmp(a, b);
  const finds = [...i.finds].sort(([a], [b]) => byUse(a, b));

  const entries = finds.flatMap(([path, f]) => (f.entry ? [{ path, why: f.entry }] : []));
  const entryPoints = fitting(
    entries,
    DIGEST_LIMITS.entryPoints,
    (e) => [e.path, e.why],
    (e) => isPath(e.path) && oneLine(e.why, WHY_CHARS),
  );
  const facts = fitting(
    i.facts,
    DIGEST_LIMITS.facts,
    (f) => [f.line],
    (f) => oneLine(f.id, FACT_CHARS) && oneLine(f.line, FACT_CHARS) && (f.path === TOP || isPath(f.path)),
  );

  const targets = new Map<string, DigestImport>();
  for (const e of [...i.outside].sort((a, b) => cmp(a.from, b.from) || a.line - b.line || cmp(a.to, b.to))) {
    const key = `${e.to}${e.folder ? "/" : ""}`;
    const had = targets.get(key);
    if (had) had.n++;
    else targets.set(key, { to: e.to, ...(e.folder ? { folder: true as const } : {}), n: 1, from: e.from, line: e.line });
  }
  const imports = fitting(
    [...targets.values()].sort((a, b) => b.n - a.n || cmp(a.to, b.to) || Number(!!a.folder) - Number(!!b.folder)),
    DIGEST_LIMITS.imports,
    (x) => [x.to, x.from],
    (x) => isPath(x.to) && isPath(x.from),
  );

  const withNames = finds
    .filter(([, f]) => f.names.length)
    .sort(([a, x], [b, y]) => Number(!!y.entry) - Number(!!x.entry) || byUse(a, b))
    .map(([path, f]): DigestDefinitions => ({ path, names: f.names, ...(f.more ? { more: f.more } : {}) }));
  let oddNames = 0;
  const plainNames = withNames.slice(0, 2 * DIGEST_LIMITS.definitions).flatMap((d) => {
    const names = d.names.filter(([name]) => oneLine(name, NAME_CHARS) && secretIn(name) === null);
    oddNames += d.names.length - names.length;
    return names.length ? [{ ...d, names }] : [];
  });
  const definitions = fitting(
    plainNames,
    DIGEST_LIMITS.definitions,
    (d) => [d.path, ...d.names.map(([name]) => name)],
    (d) => isPath(d.path),
  );

  const unread = [...i.rows.flatMap((row) => (row[1] === null ? [{ path: row[0], why: row[3] as NotReadWhy }] : [])), ...[...i.partly].sort(cmp).map((path) => ({ path, why: "imports" as const }))];
  const notRead = fitting(
    unread,
    DIGEST_LIMITS.notRead,
    (x) => [x.path],
    (x) => isPath(x.path),
  );

  const base = {
    reader: READER_VERSION,
    paths: [...i.paths].sort(cmp),
    files,
    rest,
    others: i.others,
    factsHash: factsHash(i.facts),
  };
  return {
    schemaVersion: DIGEST_SCHEMA,
    id: i.id,
    level: i.level,
    built: i.built,
    fingerprint: fingerprintOf(base),
    ...base,
    languages: [...languages].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).slice(0, DIGEST_LIMITS.languages),
    entryPoints: entryPoints.kept,
    facts: facts.kept,
    imports: imports.kept,
    definitions: definitions.kept,
    notRead: notRead.kept,
    left: {
      entryPoints: entryPoints.left,
      facts: facts.left,
      imports: imports.left,
      definitions: definitions.left + Math.max(0, withNames.length - 2 * DIGEST_LIMITS.definitions),
      notRead: notRead.left,
      odd: entryPoints.odd + facts.odd + imports.odd + definitions.odd + notRead.odd + oddNames,
    },
  };
}

// ------------------------------------------------------------------ the file of a record

/** The keys of a record in the order of its file. Each entry of a list is a line of its own. */
const KEYS = [
  "schemaVersion",
  "reader",
  "id",
  "level",
  "built",
  "fingerprint",
  "factsHash",
  "paths",
  "languages",
  "others",
  "entryPoints",
  "facts",
  "imports",
  "definitions",
  "notRead",
  "left",
  "files",
  "rest",
] as const satisfies readonly (keyof DigestRecord)[];

export function recordText(r: DigestRecord): string {
  const lines = KEYS.map((key) => {
    const value = r[key];
    const text = Array.isArray(value) && value.length ? `[\n${value.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]` : JSON.stringify(value);
    return `  ${JSON.stringify(key)}: ${text}`;
  });
  return `{\n${lines.join(",\n")}\n}\n`;
}

class NotOne extends Error {}
const must = (ok: boolean): void => {
  if (!ok) throw new NotOne();
};
const whole = (v: unknown): number => {
  must(typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
  return v as number;
};
const text = (v: unknown, max: number): string => {
  must(oneLine(v, max));
  return v as string;
};
const filePath = (v: unknown): string => {
  must(isPath(v));
  return v as string;
};
const hash = (v: unknown, chars: number): string => {
  must(typeof v === "string" && v.length === chars && /^[0-9a-f]+$/.test(v));
  return v as string;
};
function oneOf<const T extends string>(v: unknown, all: readonly T[]): T {
  must((all as readonly unknown[]).includes(v));
  return v as T;
}
const list = <T>(v: unknown, max: number, read: (x: unknown) => T): T[] => {
  must(Array.isArray(v) && v.length <= max);
  return (v as unknown[]).map(read);
};
/** An object with these keys, and at most those of `maybe` besides. */
function fields<const K extends string, const M extends string = never>(v: unknown, keys: readonly K[], maybe: readonly M[] = []): Record<K, unknown> & Partial<Record<M, unknown>> {
  must(isObj(v) && keys.every((k) => Object.hasOwn(v, k)) && Object.keys(v).every((k) => (keys as readonly string[]).includes(k) || (maybe as readonly string[]).includes(k)));
  return v as Record<K, unknown> & Partial<Record<M, unknown>>;
}
const tuple = (v: unknown, length: number): readonly unknown[] => {
  must(Array.isArray(v) && v.length === length);
  return v as unknown[];
};
const flag = (v: unknown): { folder?: true } => {
  must(v === undefined || v === true);
  return v ? { folder: true } : {};
};
const rising = (paths: readonly string[]): void => must(paths.every((p, n) => !n || paths[n - 1]! < p));

const FILE_WHYS = ["large", "binary", "refused", "unmasked"] as const satisfies readonly Exclude<NotReadWhy, "imports">[];
const KINDS = ["function", "method", "class", "type"] as const satisfies readonly DefinitionKind[];
const DAY = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

function readFile(v: unknown): FileRow {
  must(Array.isArray(v) && (v.length === 2 || v.length === 4));
  const [path, first, bytes, why] = v as unknown[];
  if (first !== null) {
    must((v as unknown[]).length === 2);
    return [filePath(path), hash(first, 16)];
  }
  return [filePath(path), null, whole(bytes), oneOf(why, FILE_WHYS)];
}

function readUnknown(v: unknown): UnknownFiles {
  const u = fields(v, ["files", "endings"]);
  const out = {
    files: whole(u.files),
    endings: list(u.endings, DIGEST_LIMITS.endings, (x) => {
      const [ending, n] = tuple(x, 2);
      return [text(ending, NAME_CHARS), whole(n)] as const;
    }),
  };
  must(out.files > 0 && out.endings.reduce((n, [, m]) => n + m, 0) <= out.files);
  must(out.endings.every(([ending, n], i) => ENDING.test(ending) && n > 0 && out.endings.findIndex(([e]) => e === ending) === i));
  return out;
}

function readRecord(v: unknown): DigestRecord {
  const r = fields(v, KEYS);
  must(r.schemaVersion === DIGEST_SCHEMA);
  const others = fields(r.others, ["docs", "data", "late"], ["unknown"]);
  const left = fields(r.left, ["entryPoints", "facts", "imports", "definitions", "notRead", "odd"]);
  const rest = r.rest === null ? null : fields(r.rest, ["files", "hash"]);
  const L = DIGEST_LIMITS;
  must(typeof r.built === "string" && DAY.test(r.built) && typeof r.id === "string" && r.id !== "" && r.id.length <= ID_CHARS);
  const out: DigestRecord = {
    schemaVersion: DIGEST_SCHEMA,
    reader: whole(r.reader),
    id: r.id as string,
    level: oneOf(r.level, ["c2", "c3"]),
    built: r.built as string,
    fingerprint: hash(r.fingerprint, 64),
    factsHash: hash(r.factsHash, 64),
    paths: list(r.paths, L.codePaths, (p) => (p === TOP ? TOP : filePath(p))),
    files: list(r.files, L.files, readFile),
    rest: rest && { files: whole(rest.files), hash: hash(rest.hash, 64) },
    others: { docs: whole(others.docs), data: whole(others.data), late: whole(others.late), ...(others.unknown === undefined ? {} : { unknown: readUnknown(others.unknown) }) },
    languages: list(r.languages, L.languages, (x) => {
      const [id, n] = tuple(x, 2);
      return [text(id, NAME_CHARS), whole(n)] as const;
    }),
    entryPoints: list(r.entryPoints, L.entryPoints, (x) => {
      const e = fields(x, ["path", "why"]);
      return { path: filePath(e.path), why: text(e.why, WHY_CHARS) };
    }),
    facts: list(r.facts, L.facts, (x) => {
      const f = fields(x, ["id", "path", "line"], ["folder"]);
      return { id: text(f.id, FACT_CHARS), path: f.path === TOP ? TOP : filePath(f.path), ...flag(f.folder), line: text(f.line, FACT_CHARS) };
    }),
    imports: list(r.imports, L.imports, (x) => {
      const m = fields(x, ["to", "n", "from", "line"], ["folder"]);
      return { to: filePath(m.to), ...flag(m.folder), n: whole(m.n), from: filePath(m.from), line: whole(m.line) };
    }),
    definitions: list(r.definitions, L.definitions, (x) => {
      const d = fields(x, ["path", "names"], ["more"]);
      const names = list(d.names, L.names, (n) => {
        const [name, kind, line] = tuple(n, 3);
        return [text(name, NAME_CHARS), oneOf(kind, KINDS), whole(line)] as const;
      });
      return { path: filePath(d.path), names, ...(d.more === undefined ? {} : { more: whole(d.more) }) };
    }),
    notRead: list(r.notRead, L.notRead, (x) => {
      const n = fields(x, ["path", "why"]);
      return { path: filePath(n.path), why: oneOf(n.why, [...FILE_WHYS, "imports"]) };
    }),
    left: {
      entryPoints: whole(left.entryPoints),
      facts: whole(left.facts),
      imports: whole(left.imports),
      definitions: whole(left.definitions),
      notRead: whole(left.notRead),
      odd: whole(left.odd),
    },
  };
  rising(out.paths);
  rising(out.files.map(([p]) => p));
  must(fingerprintOf(out) === out.fingerprint);
  return out;
}

/** A record from the text of its file, built anew from the fields dp knows, or why it is none. Never throws. */
export function parseRecord(json: string): DigestRecord | { problem: Extract<RecordProblem, "newer" | "broken"> } {
  try {
    const data: unknown = JSON.parse(json);
    if (isObj(data) && typeof data.schemaVersion === "number" && data.schemaVersion > DIGEST_SCHEMA) return { problem: "newer" };
    return readRecord(data);
  } catch {
    // Not JSON, not a digest, or nested so deep that no reader gets to its end.
    return { problem: "broken" };
  }
}

/** Every file a record names, each once. */
export function filesNamed(r: DigestRecord): Set<string> {
  const out = new Set<string>(r.files.map(([path]) => path));
  for (const e of r.entryPoints) out.add(e.path);
  for (const m of r.imports) out.add(m.to).add(m.from);
  for (const d of r.definitions) out.add(d.path);
  for (const n of r.notRead) out.add(n.path);
  for (const f of r.facts) if (!f.folder && f.path !== TOP) out.add(f.path);
  return out;
}

// ------------------------------------------------------------------ as text

/** What a digest says from the model as it is now. */
export interface LivePart {
  id: string;
  name: string;
  level: DigestLevel;
  /** The container of a component, the system of a container. */
  parentName: string;
  /** Without entries whose path dp may not open. */
  keyCode: readonly KeyCodeEntry[];
}

export interface PartView {
  part: LivePart;
  /** Its own record; null for a container all of whose code belongs to the parts inside. */
  record: DigestRecord | null;
  /** The parts inside a container that have a digest. */
  inside: readonly { part: LivePart; record: DigestRecord }[];
  /** How many parts inside have none. */
  missing: number;
  /** Its own ID, and those of all parts inside. */
  contains: ReadonlySet<string>;
  /** The parts a file belongs to now. */
  ownersOf: (file: string) => readonly Pick<LivePart, "id" | "name">[];
}

const SPAN_CHARS = 200;
// eslint-disable-next-line no-control-regex
const NOT_IN_LINE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g;

/**
 * A text from the code or the model in a code span: one line, no back-tick and no character that turns the direction, so that it can neither
 * end the span nor start a heading, a link or a tag. A "|" would end a cell of a table, also in a code span.
 */
export function span(text: string, max = SPAN_CHARS): string {
  const plain = text.replace(NOT_IN_LINE, " ").replaceAll("`", "'").replaceAll("|", "¦").trim();
  const chars = plain.length > max ? [...plain] : [];
  return `\`${(chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : plain) || "?"}\``;
}

const LANGUAGES_READ: ReadonlySet<string> = new Set(LANGUAGE_PACKS.flatMap((p) => (p.imports ? p.languages.map((l) => l.id) : [])));
/** The name of a language. An ID that dp does not know is a text of a file like any other. */
const languageText = (id: string): string => (languageName(id) === id ? span(id, 40) : languageName(id));
/** The languages of a record whose imports dp has no patterns for, by their names. */
const importsNotRead = (languages: readonly (readonly [string, number])[]): string[] => languages.flatMap(([id]) => (LANGUAGES_READ.has(id) ? [] : [languageText(id)]));

/** `- a`, `- b` … as far as they fit, then how many there are more. */
function bullets(lines: readonly string[], bytes: number, left = 0): string[] {
  const out: string[] = [];
  let used = 0;
  for (const l of lines) {
    used += Buffer.byteLength(l, "utf-8") + 3;
    if (used > bytes && out.length) break;
    out.push(`- ${l}`);
  }
  const more = lines.length - out.length + left;
  return more ? [...out, `- ${andMore(more)}`] : out;
}

const section = (title: string, lines: readonly string[], note?: string): string[] => (lines.length ? ["", `## ${title}`, "", ...(note ? [note, ""] : []), ...lines] : []);

/** What a scan fact says, without its ID, which only repeats it. */
const factText = (f: DigestFact): string => {
  const at = f.line.indexOf(" | ");
  return at < 0 ? f.line : f.line.slice(at + 3);
};

const codePathsText = (paths: readonly string[], shown: number): string => {
  if (!paths.length) return "none that dP may open";
  const first = paths.slice(0, shown).map((p) => (p === TOP ? "the whole code folder" : span(p)));
  return `${first.join(", ")}${paths.length > first.length ? ` ${andMore(paths.length - first.length)}` : ""}`;
};

/** How many code files records are made from. A file that two of them name counts once. */
export function fileCount(records: readonly Pick<DigestRecord, "files" | "rest">[]): number {
  const named = new Set(records.flatMap((r) => r.files.map(([path]) => path)));
  return named.size + records.reduce((n, r) => n + (r.rest?.files ?? 0), 0);
}

function languagesOf(records: readonly DigestRecord[]): [string, number][] {
  const n = new Map<string, number>();
  for (const r of records) for (const [id, files] of r.languages) n.set(id, (n.get(id) ?? 0) + files);
  return [...n].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
}

function filesText(records: readonly DigestRecord[]): string {
  const n = fileCount(records);
  const languages = languagesOf(records);
  // One language needs no number of its own, and with parts that share files the languages count some twice: then only which they are is said.
  const said = languages.map(([id, files]) => (records.length > 1 || languages.length === 1 ? languageText(id) : `${languageText(id)} ${count(files)}`)).join(", ");
  const beside = othersText(othersTogether(records.map((r) => r.others)));
  return `${counted(n, "code file")}${said ? ` (${said})` : ""}${beside ? `; beside them ${beside}` : ""}`;
}

/** The files of types that dp does not know, of several records together. */
export const unknownIn = (records: readonly DigestRecord[]): UnknownFiles | undefined => othersTogether(records.map((r) => r.others)).unknown;
/** "3 code files", and with them the files of types dp does not know: a part can consist of nothing else. */
function codeCount(records: readonly DigestRecord[]): string {
  const unknown = unknownIn(records);
  return `${counted(fileCount(records), "code file")}${unknown ? ` and ${unknownText(unknown)}` : ""}`;
}

/** The imports out of a part, with the parts they lead to: for a container, those of all its records that leave it. */
function importsOf(v: PartView): { m: DigestImport; owners: readonly Pick<LivePart, "id" | "name">[] }[] {
  const all = new Map<string, { m: DigestImport; first: Set<string> }>();
  for (const r of [...(v.record ? [v.record] : []), ...v.inside.map((x) => x.record)])
    for (const m of r.imports) {
      const key = `${m.to}${m.folder ? "/" : ""}`;
      const had = all.get(key);
      if (!had) all.set(key, { m, first: new Set([m.from]) });
      else {
        // The same first file in two records: parts that share it, and it counts once.
        had.m = { ...(had.m.from <= m.from ? had.m : m), n: had.m.n + m.n - Number(had.first.has(m.from)) };
        had.first.add(m.from);
      }
    }
  return [...all.values()]
    .map(({ m }) => ({ m, owners: v.ownersOf(m.to) }))
    .filter(({ owners }) => !owners.some((o) => v.contains.has(o.id)))
    .sort((a, b) => b.m.n - a.m.n || cmp(a.m.to, b.m.to));
}

/** What an import leads to, as it is said. */
const targetText = (m: DigestImport): string => (m.folder ? (dirOf(m.to) === TOP ? "the code folder" : span(`${dirOf(m.to)}/`)) : span(m.to));
const ownersText = (owners: readonly Pick<LivePart, "id" | "name">[]): string => (owners.length ? owners.map((o) => span(o.name, 80)).join(", ") : "no part of the model");
const nameText = ([name, kind, line]: DigestName): string => `${span(name, NAME_CHARS)} (${kind}, line ${line})`;
const keyCodeText = (k: KeyCodeEntry): string => `${span(k.path)}${k.name ? ` ${span(k.name, NAME_CHARS)}` : ""}${k.line ? `, line ${k.line}` : ""}`;

/** The most each section of the text takes, in bytes: together about 16 KB. */
const SECTION_BYTES = { inside: 3_000, entryPoints: 1_200, keyCode: 1_200, facts: 2_600, imports: 3_000, definitions: 4_000, notRead: 800 } as const;

/** A digest as text for people. */
export function digestMarkdown(v: PartView): string {
  const { part, record } = v;
  const records = [...(record ? [record] : []), ...v.inside.map((x) => x.record)];
  const left = (key: keyof DigestRecord["left"]): number => record?.left[key] ?? 0;
  const day = records.map((r) => r.built).sort(cmp)[0];
  const imports = importsOf(v);
  const importsLeft = records.reduce((n, r) => n + r.left.imports, 0);
  const unread = importsNotRead(languagesOf(records));
  const odd = records.reduce((n, r) => n + r.left.odd, 0);
  return [
    `# ${span(part.name)}`,
    "",
    `${LEVEL_LABEL[part.level]} ${span(part.id)}${part.parentName ? ` in ${span(part.parentName)}` : ""}. dP made this from the code${day ? ` on ${day}` : ""}, with no LLM.`,
    "",
    ...(record ? [`- Code paths: ${codePathsText(record.paths, 12)}`] : []),
    `- ${filesText(records)}`,
    ...(unread.length ? [`- dP has no patterns for the imports of ${unread.join(", ")}`] : []),
    ...(odd ? [`- ${counted(odd, "entry", "entries")} left out: too long for a line, or like a secret`] : []),
    ...section(
      "Parts inside",
      bullets(
        v.inside.map((x) => `${span(x.part.name)}: ${codeCount([x.record])} in ${codePathsText(x.record.paths, 3)}`),
        SECTION_BYTES.inside,
      ),
      v.missing ? `${counted(v.missing, "more part")} inside ${v.missing === 1 ? "has" : "have"} no digest.` : undefined,
    ),
    ...section(
      "Entry points",
      bullets(
        (record?.entryPoints ?? []).map((e) => `${span(e.path)}: ${span(e.why)}`),
        SECTION_BYTES.entryPoints,
        left("entryPoints"),
      ),
      BY_PATTERN,
    ),
    ...section(
      "Key code",
      bullets(
        part.keyCode.map((k) => `${keyCodeText(k)}${k.note ? `: ${span(k.note)}` : ""}`),
        SECTION_BYTES.keyCode,
      ),
    ),
    ...section(
      "What the code scan found",
      bullets(
        (record?.facts ?? []).map((f) => span(factText(f), 300)),
        SECTION_BYTES.facts,
        left("facts"),
      ),
    ),
    ...section(
      "Imports from outside",
      bullets(
        imports.map(({ m, owners }) => `${targetText(m)} of ${ownersText(owners)}: ${counted(m.n, "file")}, such as ${span(m.from)} in line ${m.line}`),
        SECTION_BYTES.imports,
        importsLeft,
      ),
      BY_PATTERN,
    ),
    ...section(
      "Definitions",
      bullets(
        (record?.definitions ?? []).map((d) => `${span(d.path)}: ${d.names.map(nameText).join(", ")}${d.more ? ` ${andMore(d.more)}` : ""}`),
        SECTION_BYTES.definitions,
        left("definitions"),
      ),
      BY_PATTERN,
    ),
    ...section(
      "Not read",
      bullets(
        (record?.notRead ?? []).map((n) => `${span(n.path)}: ${NOT_READ[n.why]}`),
        SECTION_BYTES.notRead,
        left("notRead"),
      ),
    ),
    "",
  ].join("\n");
}

/** Where a line of the short form comes from: the code that dp read for the digest, what the last scan stored (a file that anybody can change), or the model as it is now. */
export type DigestLineSource = "code" | "scan" | "model";
/** One line of the short form. The ID is the same as long as the line is about the same thing, whatever else the digest says. */
export interface DigestLine {
  id: string;
  text: string;
  from: DigestLineSource;
  /** Of a line from the code that also names a part of the model: the beginning of `text` that is from the code. */
  code?: string;
}
export const SHORT_CHARS = 3_000;
/** The most lines of one kind, so that one long list does not take the room of the others. */
const SHORT_LINES = { inside: 10, entry: 4, key: 6, uses: 8, fact: 6, defines: 12 } as const;
const SHORT_NAMES = 6;

function outsideLine(m: DigestImport): DigestLine {
  const read = `imports ${targetText(m)} in ${counted(m.n, "file")}`;
  return { id: `import:${m.folder ? `${dirOf(m.to)}/` : m.to}`, text: `${read}, which belongs to no part of the model`, code: read, from: "code" };
}

/** The short form of a digest, for a prompt that is about something else: the most telling lines, at most `max` characters. */
export function digestLines(v: PartView, max: number = SHORT_CHARS): DigestLine[] {
  const { record } = v;
  const [code, scan, model] = [{ from: "code" }, { from: "scan" }, { from: "model" }] as const;
  const records = [...(record ? [record] : []), ...v.inside.map((x) => x.record)];
  /** By the part they lead to: which files those are is said in the full digest. */
  const uses = new Map<string, { name: string; n: number; m: DigestImport }>();
  const outside: DigestLine[] = [];
  for (const { m, owners } of importsOf(v)) {
    for (const o of owners) {
      const had = uses.get(o.id);
      if (had) had.n += m.n;
      else uses.set(o.id, { name: o.name, n: m.n, m });
    }
    if (!owners.length) outside.push(outsideLine(m));
  }
  const used = [...uses].sort((a, b) => b[1].n - a[1].n || cmp(a[0], b[0]));
  const lines: DigestLine[] = [
    { id: "files", text: filesText(records), ...code },
    ...(record ? [{ id: "paths", text: `code paths: ${codePathsText(record.paths, 4)}`, ...model }] : []),
    ...v.inside.slice(0, SHORT_LINES.inside).map((x) => ({ id: `part:${x.part.id}`, text: `has the part ${span(x.part.name, 80)}, ${codeCount([x.record])}`, ...model })),
    ...(record?.entryPoints ?? []).slice(0, SHORT_LINES.entry).map((e) => ({ id: `entry:${e.path}`, text: `entry point ${span(e.path)}: ${span(e.why)}`, ...code })),
    ...v.part.keyCode.slice(0, SHORT_LINES.key).map((k) => ({ id: `key:${k.path}${k.name ? `#${k.name}` : k.line ? `:${k.line}` : ""}`, text: `key code ${keyCodeText(k)}`, ...model })),
    ...[
      ...used.map(([id, u]) => {
        const read = `imports code ${counted(u.n, "time")}, such as ${targetText(u.m)} in ${span(u.m.from)}, line ${u.m.line}`;
        return { id: `uses:${id}`, text: `${read}, of the part ${span(u.name, 80)}`, code: read, ...code };
      }),
      ...outside,
    ].slice(0, SHORT_LINES.uses),
    ...(record?.facts ?? []).slice(0, SHORT_LINES.fact).map((f) => ({ id: f.id, text: span(factText(f)), ...scan })),
    ...(record?.definitions ?? []).slice(0, SHORT_LINES.defines).map((d) => {
      const more = d.names.length - SHORT_NAMES + (d.more ?? 0);
      return { id: `defines:${d.path}`, text: `${span(d.path)} defines ${d.names.slice(0, SHORT_NAMES).map(nameText).join(", ")}${more > 0 ? ` ${andMore(more)}` : ""}`, ...code };
    }),
  ];
  const out: DigestLine[] = [];
  const ids = new Set<string>();
  let chars = 0;
  for (const l of lines) {
    if (ids.has(l.id)) continue; // two of a kind about the same thing: one line is enough to name it by
    ids.add(l.id);
    const mine = l.id.length + l.text.length + 6; // "- ", " | " and the line's end
    if (chars + mine > max) continue;
    chars += mine;
    out.push(l);
  }
  return out;
}

// ------------------------------------------------------------------ the map

export interface MapInput {
  /** In a fixed order, each with its containers, and those with the parts inside. A container without a record of its own has null. */
  systems: readonly { id: string; name: string; containers: readonly MapPart[] }[];
  /** How many files each folder has, itself and below, down to `MAP_DEPTH`: code, and others. */
  folders: readonly { path: string; code: number; others: OtherFiles }[];
  /** The folders with code that belongs to no part, and how many such files. */
  loose: readonly { path: string; files: number }[];
  /** How many parts with code have no digest that may be shown. */
  missing: number;
  /** The code folder has more files than dp lists. */
  cut: boolean;
  ownersOf: PartView["ownersOf"];
}
export interface MapPart {
  part: LivePart;
  record: DigestRecord | null;
  /** The part has code of its own and no digest that may be shown. */
  due: boolean;
  /** The parts inside, all of them. Null: no digest that may be shown. */
  inside: readonly { part: LivePart; record: DigestRecord | null }[];
}

/** What the map says of a part with code and no digest. */
const NO_DIGEST = "no digest";

/** How deep the folders of the map go. */
export const MAP_DEPTH = 2;
const MAP_LINES = { parts: 300, folders: 80, entries: 60, keyCode: 80, imports: 120, loose: 40 } as const;

const row = (...cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
function table(head: readonly string[], rows: readonly string[], max: number): string[] {
  if (!rows.length) return [];
  const more = rows.length - Math.min(rows.length, max);
  return [row(...head), row(...head.map(() => "---")), ...rows.slice(0, max), ...(more ? ["", `${andMore(more)[0]!.toUpperCase()}${andMore(more).slice(1)}.`] : [])];
}

/**
 * The whole system on one page. `bare`: with IDs for names and without key code, for the mark that says whether the map is up to date
 * (`mapMark`): what is read live makes nothing out of date.
 */
export function mapMarkdown(m: MapInput, bare = false): string {
  const said = (p: Pick<LivePart, "id" | "name">): string => span(bare ? p.id : p.name, 80);
  const all = m.systems.flatMap((s) => s.containers.flatMap((c) => [{ part: c.part, record: c.record }, ...c.inside]));
  const withRecord = all.flatMap(({ part, record }) => (record ? [{ part, record }] : []));
  const capped = (lines: readonly string[], max: number): string[] => (lines.length > max ? [...lines.slice(0, max), `- ${andMore(lines.length - max)}`] : [...lines]);

  const parts = m.systems.flatMap((s) => [
    `- ${bare ? span(s.id) : span(s.name, 80)}`,
    ...s.containers.flatMap((c) => {
      const records = [c.record, ...c.inside.map((x) => x.record)].filter((r) => r !== null);
      const where = c.record ? ` in ${codePathsText(c.record.paths, 4)}` : "";
      // Files are counted from the digests, so what has none is said and never counted as nothing.
      const without = Number(c.due) + c.inside.filter((x) => !x.record).length;
      const notCounted = !without ? "" : c.due ? ", and code of its own that has no digest" : `, without ${counted(without, "part")} that ${without === 1 ? "has" : "have"} no digest`;
      return [
        `  - ${said(c.part)}: ${records.length || !without ? `${codeCount(records)}${where}${notCounted}` : NO_DIGEST}`,
        ...c.inside.map((x) => `    - ${said(x.part)}: ${x.record ? `${codeCount([x.record])} in ${codePathsText(x.record.paths, 3)}` : NO_DIGEST}`),
      ];
    }),
  ]);

  /** Which part imports which: from the files their digests name, and the parts those belong to now. */
  const between = new Map<string, { from: Pick<LivePart, "id" | "name">; to: Pick<LivePart, "id" | "name"> | null; n: number; example: DigestImport }>();
  let notNamed = 0;
  for (const { part, record } of withRecord) {
    notNamed += record.left.imports;
    for (const i of record.imports) {
      const owners = m.ownersOf(i.to);
      for (const to of owners.length ? owners : [null]) {
        const key = JSON.stringify([part.id, to?.id ?? null]);
        const had = between.get(key);
        if (had) had.n += i.n;
        else between.set(key, { from: part, to, n: i.n, example: i });
      }
    }
  }
  const imports = [...between.values()].sort((a, b) => b.n - a.n || cmp(a.from.id, b.from.id) || cmp(a.to?.id ?? "", b.to?.id ?? ""));
  const notes = [
    ...(m.missing ? [`${counted(m.missing, "part")} with code ${m.missing === 1 ? "has" : "have"} no digest, so what ${m.missing === 1 ? "it imports is" : "they import is"} not here.`] : []),
    ...(notNamed ? [`The digests leave out ${counted(notNamed, "imported file")}, so there can be more.`] : []),
  ];

  return [
    "# Map of the code",
    "",
    "dP made this from the digests in this folder and a listing of the code folder, with no LLM.",
    ...section("Systems and containers", capped(parts, MAP_LINES.parts)),
    ...section(
      "Folders",
      table(
        ["Folder", "Code files", "Other files"],
        m.folders.map((f) =>
          row(f.path === TOP ? "the code folder" : span(f.path), count(f.code), `${count(othersCount(f.others))}${f.others.unknown ? `, of them ${unknownText(f.others.unknown)}` : ""}`),
        ),
        MAP_LINES.folders,
      ),
      m.cut ? "The code folder has more files than dP lists: only the code paths of the model are counted here." : undefined,
    ),
    ...section(
      "Entry points",
      capped(
        withRecord.flatMap(({ part, record }) => record.entryPoints.map((e) => `- ${span(e.path)} (${said(part)}): ${span(e.why)}`)),
        MAP_LINES.entries,
      ),
      BY_PATTERN,
    ),
    ...(bare
      ? []
      : section(
          "Key code",
          capped(
            all.flatMap(({ part }) => part.keyCode.map((k) => `- ${keyCodeText(k)} (${said(part)})`)),
            MAP_LINES.keyCode,
          ),
        )),
    ...section(
      "Which part imports which",
      table(
        ["Part", "Imports code of", "Times", "For example"],
        imports.map((x) => row(said(x.from), x.to ? said(x.to) : "no part of the model", count(x.n), `${targetText(x.example)} in ${span(x.example.from)}, line ${x.example.line}`)),
        MAP_LINES.imports,
      ),
      [BY_PATTERN, ...notes].join(" "),
    ),
    ...section(
      "Code that belongs to no part",
      capped(
        m.loose.map((f) => `- ${f.path === TOP ? "the code folder itself" : span(f.path)}: ${counted(f.files, "code file")}`),
        MAP_LINES.loose,
      ),
    ),
    "",
  ].join("\n");
}

// ------------------------------------------------------------------ the mark at the end of a text

/**
 * The last line of a text dp wrote. `what`: the name of its file without the ending, or "map". Of a digest the hash is over the text above it: so
 * dp can tell its own file, which nobody changed since, and remove it when the part is gone. Of the map it is over the map without names (`bare`),
 * so that a new name or a new pin does not make it out of date.
 */
const markLine = (what: string, hash: string): string => `<!-- dp ${what} ${hash} -->\n`;
const MARK_RE = /\n<!-- dp ([a-z0-9_-]{1,100}) ([0-9a-f]{16}) -->\n$/;

/** The hash is over the sentences as they were first written, with "dp", so that the maps projects have stay up to date. */
const asFirstWritten = (text: string): string => text.replace(/\bdP(?= (?:made this from|may open|lists:|found these by|does not read))/g, "dp");
export const mapMark = (m: MapInput): string => sha256(asFirstWritten(mapMarkdown(m, true))).slice(0, 16);

/** The text as it is written: what looks like a secret in it is masked, as a last net, and the mark is put below. Null: it could not be masked. */
export function withMark(what: string, text: string, hash?: string): string | null {
  const r = redactText(text);
  if (r.failed) return null;
  return `${r.text}\n${markLine(what, hash ?? sha256(r.text).slice(0, 16))}`;
}

/** Whether the mark of this file stands on some line of a text: dp wrote it once, and somebody wrote below it, or git put two together. */
export const markWithin = (text: string, what: string): boolean => new RegExp(`^<!-- dp ${what} [0-9a-f]{16} -->$`, "m").test(text);

/** The mark of a text, and what stands above it. */
export function markOf(text: string): { what: string; hash: string; holds: boolean } | null {
  const m = MARK_RE.exec(text.slice(-200));
  if (!m) return null;
  const [line, what, hash] = m as unknown as [string, string, string];
  return { what, hash, holds: sha256(text.slice(0, text.length - line.length)).slice(0, 16) === hash };
}

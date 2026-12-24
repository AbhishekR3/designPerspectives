/**
 * The stored answers of the interview, `architecture/import/interview.json` (COD-17): committed, in a fixed key order, merged by
 * card ID, and never written over when it cannot be read. `parseInterview`, `interviewData`, `parseSave` and `mergeInterview` are
 * pure; importStatus.ts has the save that puts them together (`saveInterview`).
 *
 * A save is all or nothing: one value that does not hold and nothing of the body is stored. What a card offers comes from the plan
 * of this moment, so an answer to something the page no longer shows is refused, not guessed at. `by`, `at`, `taken`, `all`, `bmo`
 * and `was` are only ever set here.
 */

import fs from "node:fs";
import path from "node:path";
import { secretIn } from "../assistant/redact.js";
import { cleanRel, sha1 } from "../core/codeFiles.js";
import { cleanKeyCode, ModelError, slugify } from "../core/modelEdits.js";
import { atomicWrite, isHidden, isObj, lineBreaksAsSpaces, localPathProblem, stableJson, trimEndSlashes } from "../core/util.js";
import {
  DONT_KNOW,
  IMPORT_OBJECT_TYPES,
  REJECTED_IN_REVIEW,
  type CommentTarget,
  type FieldError,
  type FilledCard,
  type FilledField,
  type InterviewAnswer,
  type InterviewAnswerInput,
  type InterviewCard,
  type InterviewColumn,
  type InterviewContext,
  type InterviewEnd,
  type InterviewFileRef,
  type InterviewFromBmo,
  type InterviewOption,
  type InterviewSave,
  type InterviewSection,
  type InterviewSuggestion,
  type InterviewTicks,
  type InterviewValue,
  type KeyCodeEntry,
} from "../shared/types.js";
import { filledCard, picksNow } from "../shared/interviewOptions.js";
import { thingWords } from "../shared/interviewWords.js";
import { isUses } from "./checks.js";
import { compileGlob } from "./globs.js";
import { importDir, intakeData, intakeErrorText, notJson, parseIntake, unreadableFile, type Intake } from "./intake.js";
import type { InterviewModel, InterviewPlan } from "./interview.js";
import { CITES_MAX, fromBmo } from "./interviewBmoCards.js";
import { BMO_SECTION, cardIds, endsProblem, familyOf, fieldsAsked, fill, isFromBmo, LIST_CHARS, NAME_CHARS, onChecklist, OTHER_CATEGORY, ROWS_MAX, standingOf } from "./interviewFamilies.js";
import { TEXTS } from "./interviewTexts.js";
import { MAX_EVIDENCE_TEXT, MAX_STRING, pointer } from "./schema.js";

/** The last draft made from a section, and when. */
export interface InterviewDraftRecord {
  draftId: string;
  at: string;
  /** `at` of the section's draft before this one. While this one is open, that is the last one that can have reached main. */
  before?: string;
}

export interface InterviewFile {
  schemaVersion: 1;
  /** By card ID. */
  answers: Record<string, InterviewAnswer>;
  /** By section ID. */
  context: Record<string, InterviewContext>;
  /** By section ID. */
  drafts: Record<string, InterviewDraftRecord>;
  /** Card ID to the model ID its answer became, written by the build. */
  made: Record<string, string>;
}

export const INTERVIEW_LIMITS = { answers: 10_000, cardId: 1_000, note: 2_000, context: 5_000, rows: 50, files: 10, path: 1_000, bytes: 4 * 1024 * 1024 } as const;

export const emptyInterview = (): InterviewFile => ({ schemaVersion: 1, answers: {}, context: {}, drafts: {}, made: {} });

export const interviewPath = (projectDir: string): string => path.join(importDir(projectDir), "interview.json");

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** What stands under `key`, never something every object has ("constructor"). */
const own = <T>(map: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
/** A record from entries: `fromEntries` keeps a key such as `__proto__` as a key. */
const record = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> => Object.fromEntries(entries);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

// ---------------------------------------------------------------- the file

/** A name of a field or a column. */
const KEY_CHARS = 100;
/** An option's ID: a card ID with `card:` in front, or `new:` and a typed text. */
const OPTION_CHARS = INTERVIEW_LIMITS.cardId + 10;
const PERSON_CHARS = 1_000;
const TIME_CHARS = 100;
const ROW_KEYS = 20;
/** Code paths of one thing: the limit of an import file. */
const CODE_PATHS = 200;
/** Fields one answer can name in `filled`: no card has as many. */
const FILLED_KEYS = 20;

type Problem = { path: string; message: string };

/** Checks the shape of parsed JSON. Every problem names its place; a value with one is left out of the result. */
class Shape {
  readonly errors: Problem[] = [];
  err(at: string, message: string): null {
    this.errors.push({ path: at.length > 300 ? `${at.slice(0, 300)}…` : at, message });
    return null;
  }
  /** The object at `at`, with no other keys than `keys`. */
  object(v: unknown, at: string, keys: readonly string[]): Record<string, unknown> | null {
    if (!isObj(v)) return this.err(at, "must be an object");
    for (const k of Object.keys(v)) if (!keys.includes(k)) this.err(at ? `${at}.${k}` : k, "unknown field");
    return v;
  }
  text(v: unknown, at: string, max: number, empty = false): string | null {
    if (typeof v !== "string") return this.err(at, "must be text");
    if (!empty && v === "") return this.err(at, "must not be empty");
    return v.length > max ? this.err(at, `must be at most ${max} characters`) : v;
  }
  /** `null`: an unsigned save with no git name. */
  person(v: unknown, at: string): string | null {
    return v === null ? null : this.text(v, at, PERSON_CHARS, true);
  }
  list<T>(v: unknown, at: string, max: number, each: (x: unknown, at: string) => T | null): T[] | null {
    if (!Array.isArray(v)) return this.err(at, "must be a list");
    if (v.length > max) return this.err(at, `must have at most ${max} entries`);
    return v.flatMap((x, i) => {
      const one = each(x, `${at}[${i}]`);
      return one === null ? [] : [one];
    });
  }
  map<T>(v: unknown, at: string, max: number, keyChars: number, each: (x: unknown, at: string) => T | null): Record<string, T> | null {
    if (!isObj(v)) return this.err(at, "must be an object");
    const entries = Object.entries(v);
    if (entries.length > max) return this.err(at, `must have at most ${max} entries`);
    return record(
      entries.flatMap(([k, x]): [string, T][] => {
        if (!k || k.length > keyChars) {
          this.err(`${at}.${k}`, `the name must have 1 to ${keyChars} characters`);
          return [];
        }
        const one = each(x, `${at}.${k}`);
        return one === null ? [] : [[k, one]];
      }),
    );
  }
}

/** One value, by its shape alone: which field it belongs to is not known here. */
function shapeOfValue(s: Shape, v: unknown, at: string): InterviewValue | null {
  if (typeof v === "string") return s.text(v, at, LIST_CHARS, true);
  if (Array.isArray(v))
    // Rows hold texts; an entry of key code can have a line number too.
    return s.list(v, at, INTERVIEW_LIMITS.rows, (row, rat) => {
      if (!isObj(row)) return s.err(rat, "must be an object");
      const entries = Object.entries(row);
      if (entries.length > ROW_KEYS) return s.err(rat, `must have at most ${ROW_KEYS} fields`);
      for (const [k, x] of entries) {
        if (k.length > KEY_CHARS) return s.err(rat, "has a field name that is too long");
        if (k === "line" && typeof x === "number") {
          if (!Number.isInteger(x) || x < 1) return s.err(`${rat}.line`, "must be a whole number from 1");
        } else if (s.text(x, `${rat}.${k}`, LIST_CHARS, true) === null) return null;
      }
      return record(entries);
    }) as Record<string, string>[] | null;
  if (!isObj(v)) return s.err(at, "must be text, a list or an object");
  if (Array.isArray(v.yes) || Array.isArray(v.no)) {
    s.object(v, at, ["yes", "no"]);
    const ids = (l: unknown, lat: string) => s.list(l, lat, INTERVIEW_LIMITS.answers, (x, xat) => s.text(x, xat, OPTION_CHARS));
    const [yes, no] = [ids(v.yes, `${at}.yes`), ids(v.no, `${at}.no`)];
    return yes && no ? { yes, no } : null;
  }
  return s.map(v, at, INTERVIEW_LIMITS.answers, INTERVIEW_LIMITS.cardId, (x, xat) => s.text(x, xat, OPTION_CHARS));
}

function shapeOfFile(s: Shape, v: unknown, at: string): InterviewFileRef | null {
  if (!isObj(v)) return s.err(at, "must be an object");
  if (Object.hasOwn(v, "code")) {
    s.object(v, at, ["code"]);
    const code = s.text(v.code, `${at}.code`, INTERVIEW_LIMITS.path);
    return code === null ? null : { code };
  }
  s.object(v, at, ["local", "name"]);
  const local = s.text(v.local, `${at}.local`, INTERVIEW_LIMITS.path);
  const name = s.text(v.name, `${at}.name`, INTERVIEW_LIMITS.path);
  return local === null || name === null ? null : { local, name };
}

const shapeOfFiles = (s: Shape, v: unknown, at: string) => s.list(v, at, INTERVIEW_LIMITS.files, (x, xat) => shapeOfFile(s, x, xat));

/** One place BMO points to. Never what a person said: BMO cannot say that for them. */
function shapeOfCite(s: Shape, v: unknown, at: string): NonNullable<InterviewFromBmo["cites"]>[number] | null {
  if (!isObj(v)) return s.err(at, "must be an object");
  if (v.kind === "scan") {
    s.object(v, at, ["kind", "fact"]);
    const fact = s.text(v.fact, `${at}.fact`, MAX_STRING);
    return fact === null ? null : { kind: "scan", fact };
  }
  if (v.kind !== "file") return s.err(`${at}.kind`, 'must be "file" or "scan"');
  s.object(v, at, ["kind", "path", "lines", "text"]);
  const path = s.text(v.path, `${at}.path`, INTERVIEW_LIMITS.path);
  const text = v.text === undefined ? undefined : s.text(v.text, `${at}.text`, MAX_EVIDENCE_TEXT, true);
  const lines = v.lines;
  if (lines !== undefined && !(Array.isArray(lines) && lines.length === 2 && lines.every((n) => Number.isInteger(n) && (n as number) >= 1)))
    return s.err(`${at}.lines`, "must be two whole numbers from 1");
  return path === null || text === null ? null : { kind: "file", path, ...(lines ? { lines: lines as [number, number] } : {}), ...(text === undefined ? {} : { text }) };
}

/** What an answer took from BMO, besides its values. */
function shapeOfBmo(s: Shape, v: unknown, at: string): InterviewFromBmo | null {
  if (!isObj(v)) return s.err(at, "must be an object");
  const cites = v.cites === undefined ? undefined : s.list(v.cites, `${at}.cites`, CITES_MAX, (x, xat) => shapeOfCite(s, x, xat));
  const pointed = cites ? { cites } : {};
  if (v.kind === "line") {
    s.object(v, at, ["kind", "from", "to", "cites"]);
    const end = (x: unknown, xat: string): InterviewEnd | null => {
      const t = s.text(x, xat, OPTION_CHARS);
      return t === null || t === "own" || /^(el|card):./s.test(t) ? (t as InterviewEnd | null) : s.err(xat, 'must be "own", or start with "el:" or "card:"');
    };
    const [from, to] = [end(v.from, `${at}.from`), end(v.to, `${at}.to`)];
    return from === null || to === null ? null : { kind: "line", from, to, ...pointed };
  }
  if (v.kind !== "object") return s.err(`${at}.kind`, 'must be "object" or "line"');
  s.object(v, at, ["kind", "type", "name", "external", "codePaths", "cites"]);
  const type = IMPORT_OBJECT_TYPES.find((t) => t === v.type) ?? s.err(`${at}.type`, `must be one of ${IMPORT_OBJECT_TYPES.join(", ")}`);
  const name = s.text(v.name, `${at}.name`, NAME_CHARS);
  if (v.external !== undefined && v.external !== true) s.err(`${at}.external`, "must be true, or left out");
  const codePaths = v.codePaths === undefined ? undefined : s.list(v.codePaths, `${at}.codePaths`, CODE_PATHS, (x, xat) => s.text(x, xat, INTERVIEW_LIMITS.path));
  return type === null || name === null ? null : { kind: "object", type, name, ...(v.external ? { external: true } : {}), ...(codePaths ? { codePaths } : {}), ...pointed };
}

/** What was chosen, by whom and when. */
function shapeOfGiven(s: Shape, o: Record<string, unknown>, at: string): NonNullable<InterviewAnswer["was"]> {
  const out: ReturnType<typeof shapeOfGiven> = { choice: s.text(o.choice, `${at}.choice`, KEY_CHARS) ?? "", by: s.person(o.by, `${at}.by`), at: s.text(o.at, `${at}.at`, TIME_CHARS) ?? "" };
  if (o.all === true) out.all = true;
  else if (o.all !== undefined) s.err(`${at}.all`, "must be true, or left out");
  return out;
}

function shapeOfAnswer(s: Shape, v: unknown, at: string): InterviewAnswer | null {
  const before = s.errors.length;
  const o = s.object(v, at, ["choice", "values", "taken", "note", "files", "of", "all", "bmo", "was", "by", "at"]);
  if (!o) return null;
  const out: InterviewAnswer = shapeOfGiven(s, o, at);
  if (o.values !== undefined) out.values = s.map(o.values, `${at}.values`, KEY_CHARS, KEY_CHARS, (x, xat) => shapeOfValue(s, x, xat)) ?? {};
  if (o.taken !== undefined)
    out.taken = s.map(o.taken, `${at}.taken`, KEY_CHARS, KEY_CHARS, (x, xat): "scan" | "bmo" | null => (x === "scan" || x === "bmo" ? x : s.err(xat, 'must be "scan" or "bmo"'))) ?? {};
  if (o.note !== undefined) out.note = s.text(o.note, `${at}.note`, INTERVIEW_LIMITS.note) ?? "";
  if (o.files !== undefined) out.files = shapeOfFiles(s, o.files, `${at}.files`) ?? [];
  if (o.of !== undefined) out.of = s.text(o.of, `${at}.of`, KEY_CHARS) ?? "";
  if (o.bmo !== undefined) {
    const bmo = shapeOfBmo(s, o.bmo, `${at}.bmo`);
    if (bmo) out.bmo = bmo;
  }
  if (o.was === null) out.was = null;
  else if (o.was !== undefined) {
    const was = s.object(o.was, `${at}.was`, ["choice", "by", "at", "all"]);
    if (was) out.was = shapeOfGiven(s, was, `${at}.was`);
  }
  return s.errors.length === before ? out : null;
}

/** Shapes and limits only: any card ID, choice key and field key passes, so a later dp's answers stay readable. */
export function parseInterview(data: unknown): { file: InterviewFile; errors: { path: string; message: string }[] } {
  const s = new Shape();
  const file = emptyInterview();
  const o = s.object(data, "", ["schemaVersion", "answers", "context", "drafts", "made"]);
  if (!o) return { file, errors: s.errors };
  if (o.schemaVersion !== 1) s.err("schemaVersion", "must be 1");
  const { answers, cardId } = INTERVIEW_LIMITS;
  if (o.answers !== undefined) file.answers = s.map(o.answers, "answers", answers, cardId, (x, at) => shapeOfAnswer(s, x, at)) ?? {};
  if (o.context !== undefined)
    file.context =
      s.map(o.context, "context", answers, cardId, (x, at) => {
        const c = s.object(x, at, ["text", "files", "by", "at"]);
        if (!c) return null;
        const text = s.text(c.text, `${at}.text`, INTERVIEW_LIMITS.context, true);
        const files = c.files === undefined ? undefined : shapeOfFiles(s, c.files, `${at}.files`);
        const [by, when] = [s.person(c.by, `${at}.by`), s.text(c.at, `${at}.at`, TIME_CHARS)];
        return text === null || files === null || when === null ? null : { text, ...(files ? { files } : {}), by, at: when };
      }) ?? {};
  if (o.drafts !== undefined)
    file.drafts =
      s.map(o.drafts, "drafts", answers, cardId, (x, at) => {
        const d = s.object(x, at, ["draftId", "at", "before"]);
        const draftId = d && s.text(d.draftId, `${at}.draftId`, OPTION_CHARS);
        const when = d && s.text(d.at, `${at}.at`, TIME_CHARS);
        const before = d?.before === undefined ? undefined : s.text(d.before, `${at}.before`, TIME_CHARS);
        return draftId && when && before !== null ? { draftId, at: when, ...(before === undefined ? {} : { before }) } : null;
      }) ?? {};
  // A key of a row has a "#" and the slug of the row's name behind the card's ID.
  if (o.made !== undefined) file.made = s.map(o.made, "made", answers, cardId * 2, (x, at) => s.text(x, at, OPTION_CHARS)) ?? {};
  return { file, errors: s.errors };
}

const sorted = <T, U>(map: Readonly<Record<string, T>>, data: (v: T) => U): Record<string, U> =>
  record(
    Object.keys(map)
      .sort(cmp)
      .map((k): [string, U] => [k, data(map[k]!)]),
  );

const isTicks = (v: InterviewValue): v is InterviewTicks => isObj(v) && Array.isArray(v.yes) && Array.isArray(v.no);

const valueData = (v: InterviewValue): unknown =>
  typeof v === "string" || Array.isArray(v) ? v : isTicks(v) ? { yes: [...v.yes].sort(cmp), no: [...v.no].sort(cmp) } : sorted(v as Record<string, string>, (x) => x);

const fileData = (f: InterviewFileRef): unknown => ("code" in f ? { code: f.code } : { local: f.local, name: f.name });

const bmoData = (b: InterviewFromBmo): unknown => ({
  kind: b.kind,
  ...(b.kind === "line" ? { from: b.from, to: b.to } : { type: b.type, name: b.name, ...(b.external ? { external: true } : {}), ...(b.codePaths?.length ? { codePaths: b.codePaths } : {}) }),
  ...(b.cites?.length
    ? { cites: b.cites.map((c) => (c.kind === "scan" ? { kind: c.kind, fact: c.fact } : { kind: c.kind, path: c.path, ...(c.lines ? { lines: c.lines } : {}), ...(c.text ? { text: c.text } : {}) })) }
    : {}),
});

const answerData = (a: InterviewAnswer): Record<string, unknown> => ({
  choice: a.choice,
  ...(a.values && Object.keys(a.values).length ? { values: sorted(a.values, valueData) } : {}),
  ...(a.taken && Object.keys(a.taken).length ? { taken: sorted(a.taken, (x) => x) } : {}),
  ...(a.note ? { note: a.note } : {}),
  ...(a.files?.length ? { files: a.files.map(fileData) } : {}),
  ...(a.of ? { of: a.of } : {}),
  ...(a.all ? { all: true } : {}),
  // What BMO proposed and nobody wants stays out of git, whoever put it into the file.
  ...(a.bmo && (a.choice === "yes" || a.choice === REJECTED_IN_REVIEW) ? { bmo: bmoData(a.bmo) } : {}),
  ...(a.was !== undefined && a.choice === REJECTED_IN_REVIEW ? { was: a.was && { choice: a.was.choice, by: a.was.by, at: a.was.at, ...(a.was.all ? { all: true } : {}) } } : {}),
  by: a.by,
  at: a.at,
});

const contextData = (c: InterviewContext): Record<string, unknown> => ({ text: c.text, ...(c.files?.length ? { files: c.files.map(fileData) } : {}), by: c.by, at: c.at });

/** The object to write, in the fixed key order. */
export function interviewData(file: InterviewFile): Record<string, unknown> {
  return {
    schemaVersion: 1,
    answers: sorted(file.answers, answerData),
    context: sorted(file.context, contextData),
    drafts: sorted(file.drafts, (d) => ({ draftId: d.draftId, at: d.at, ...(d.before === undefined ? {} : { before: d.before }) })),
    made: sorted(file.made, (id) => id),
  };
}

/** The bytes to write. A ModelError when they could not be read back: over a limit, for example. */
export function interviewText(file: InterviewFile): string {
  const data = interviewData(file);
  const [e] = parseInterview(data).errors;
  if (e) throw new ModelError(`The answers cannot be stored: ${e.path} ${e.message}.`);
  const text = stableJson(data);
  if (Buffer.byteLength(text, "utf-8") > INTERVIEW_LIMITS.bytes) throw new ModelError(`The answers cannot be stored: interview.json would be larger than ${INTERVIEW_LIMITS.bytes / 1024 / 1024} MB.`);
  return text;
}

/** The stored answers (empty when there is no file). `problem`: the file is there and cannot be read; then nothing may be written. */
export function readInterview(projectDir: string): { file: InterviewFile; problem: string | null } {
  const file = interviewPath(projectDir);
  const bad = (reason: string) => ({ file: emptyInterview(), problem: fill(TEXTS.unreadable, { file: "interview.json", reason }) });
  const reason = unreadableFile(file) ?? (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? "it is a link" : null);
  // A cloned repository can hold a link to any file of this computer, and what is in the answers is shown to everyone.
  if (reason) return bad(reason);
  let text: string;
  try {
    if (fs.statSync(file).size > INTERVIEW_LIMITS.bytes) return bad(`it is larger than ${INTERVIEW_LIMITS.bytes / 1024 / 1024} MB`);
    text = fs.readFileSync(file, "utf-8");
  } catch (e) {
    return e instanceof Error && "code" in e && e.code === "ENOENT" ? { file: emptyInterview(), problem: null } : bad("it cannot be read");
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return bad(`it is ${notJson(e, text)}`);
  }
  const r = parseInterview(data);
  const [first] = r.errors;
  if (!first) return { file: r.file, problem: null };
  return bad(`${first.path ? `${first.path} ` : "it "}${first.message}${r.errors.length > 1 ? `, and ${r.errors.length - 1} more` : ""}`);
}

/** Atomic. Refused with a ModelError when the file on disk cannot be read, or when what would be written could not be. */
export function writeInterview(projectDir: string, file: InterviewFile): void {
  const { problem } = readInterview(projectDir);
  if (problem) throw new ModelError(problem);
  atomicWrite(interviewPath(projectDir), interviewText(file));
}

/** The left-out folders a person added back to the components (`about:folders`), sorted: `ScanOptions.addBack`. */
export function foldersAddedBack(file: InterviewFile): string[] {
  const folders = own(file.answers, "about:folders")?.values?.folders;
  if (!isObj(folders)) return [];
  return Object.entries(folders)
    .filter(([, v]) => v === "back")
    .map(([k]) => k)
    .sort(cmp);
}

// ---------------------------------------------------------------- the body of a save

/** The body of `PUT /api/import/interview/answers`, by its shape: unknown keys and wrong types are errors, with pointers. */
export function parseSave(body: unknown): { save: InterviewSave; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const err = (at: string, message: string): void => void errors.push({ pointer: at, message });
  const object = (v: unknown, at: string, keys: readonly string[]): v is Record<string, unknown> => {
    if (!isObj(v)) {
      err(at, "This must be an object.");
      return false;
    }
    for (const k of Object.keys(v)) if (!keys.includes(k)) err(pointer(at, k), `"${k}" is not known here.`);
    return true;
  };
  const map = <T>(v: unknown, at: string, each: (x: unknown, at: string) => T | undefined): Record<string, T> => {
    if (!isObj(v)) {
      err(at, "This must be an object.");
      return {};
    }
    const entries = Object.entries(v);
    if (entries.length > INTERVIEW_LIMITS.answers) {
      err(at, `At most ${INTERVIEW_LIMITS.answers} are taken at once.`);
      return {};
    }
    return record(
      entries.flatMap(([k, x]): [string, T][] => {
        const one = each(x, pointer(at, k));
        return one === undefined ? [] : [[k, one]];
      }),
    );
  };
  const text = (v: unknown, at: string, max: number): string => {
    if (typeof v !== "string") err(at, "This must be text.");
    else if (v.length > max) err(at, `This can have at most ${max} characters.`);
    else return v;
    return "";
  };
  const files = (v: unknown, at: string): InterviewFileRef[] => {
    if (!Array.isArray(v)) {
      err(at, "This must be a list.");
      return [];
    }
    if (v.length > INTERVIEW_LIMITS.files) err(at, `At most ${INTERVIEW_LIMITS.files} files can be named.`);
    return v.slice(0, INTERVIEW_LIMITS.files).flatMap((x, i): InterviewFileRef[] => {
      const fat = pointer(at, i);
      const code = isObj(x) && Object.hasOwn(x, "code");
      if (!object(x, fat, code ? ["code"] : ["local", "name"])) return [];
      if (code) return [{ code: text(x.code, pointer(fat, "code"), INTERVIEW_LIMITS.path) }];
      return [{ local: text(x.local, pointer(fat, "local"), INTERVIEW_LIMITS.path), name: text(x.name, pointer(fat, "name"), INTERVIEW_LIMITS.path) }];
    });
  };

  const save: InterviewSave = {};
  if (!object(body, "", ["answers", "approve", "context"])) return { save, errors };
  if (body.answers !== undefined)
    save.answers = map(body.answers, "/answers", (x, at): InterviewAnswerInput | null | undefined => {
      if (x === null) return null;
      if (!object(x, at, ["choice", "values", "note", "files", "of", "filled"])) return undefined;
      const input: InterviewAnswerInput = { choice: text(x.choice, pointer(at, "choice"), KEY_CHARS), of: text(x.of, pointer(at, "of"), KEY_CHARS) };
      // What a value has to be is known only once its field is: `mergeInterview`.
      if (isObj(x.values)) input.values = x.values as Record<string, InterviewValue>;
      else if (x.values !== undefined) err(pointer(at, "values"), "This must be an object.");
      if (x.note !== undefined) input.note = text(x.note, pointer(at, "note"), INTERVIEW_LIMITS.note);
      if (x.files !== undefined) input.files = files(x.files, pointer(at, "files"));
      if (x.filled !== undefined) {
        if (!strings(x.filled) || x.filled.length > FILLED_KEYS || x.filled.some((k) => k.length > KEY_CHARS)) err(pointer(at, "filled"), `This must be a list of at most ${FILLED_KEYS} field names.`);
        else input.filled = x.filled;
      }
      return input;
    });
  if (body.approve !== undefined) save.approve = map(body.approve, "/approve", (x, at) => text(x, at, KEY_CHARS));
  if (body.context !== undefined)
    save.context = map(body.context, "/context", (x, at): NonNullable<InterviewSave["context"]>[string] | undefined => {
      if (x === null) return null;
      if (!object(x, at, ["text", "files"])) return undefined;
      return { text: text(x.text, pointer(at, "text"), INTERVIEW_LIMITS.context), ...(x.files === undefined ? {} : { files: files(x.files, pointer(at, "files")) }) };
    });
  return { save, errors };
}

// ---------------------------------------------------------------- merging

/** What a save asks of the code folder. */
export interface CodeLook {
  /** Why dp's rules close the path, whether or not something is there (a closed file is never looked for); null: open. */
  closed(rel: string): string | null;
  kind(rel: string): "file" | "dir" | null;
}

export interface MergeInput {
  plan: InterviewPlan;
  intake: Intake;
  /** Who answers (signed-in name, else the git name). */
  who: string | null;
  /** ISO time. */
  now: string;
  /** Asked only when an answer names a path. `problem`: dp cannot tell which files are closed. Left out: paths are checked by their form alone. */
  code?: () => CodeLook | { problem: string };
  /** The home folder of the account dp runs as: a path below it is stored with `~/`. Left out: paths are stored as typed. */
  home?: string;
  /** What BMO suggests now (`InterviewBmo.suggestions`): a text that is one of them is BMO's, not typed (`taken`). */
  suggestions?: readonly InterviewSuggestion[];
}

/** A package a person described to have it known in every scan: the next one finds `system` by it. */
export interface KnownPackage {
  card: string;
  ecosystem: string;
  name: string;
  system: string;
  category: string;
}

export interface MergeResult {
  /** Not empty: nothing may be saved. Pointers into the body, such as `/answers/c1:system:Stripe/values/name`. */
  errors: FieldError[];
  file: InterviewFile;
  intake: Intake;
  skipped: { id: string; why: string }[];
  notes: string[];
  /** For `ChecklistStore.syncInterview`. */
  checklist: { add: { key: string; text: string; target?: CommentTarget }[]; gone: string[] };
  /** Packages this save added to the intake's services. */
  known: KnownPackage[];
}

/**
 * "None" of a list says it of everything the list showed: each is stored as seen and left, as unticked ones are, so that only
 * what a later scan adds is asked about.
 */
function noneOf(card: FilledCard): Record<string, InterviewValue> {
  if (familyOf(card.id)?.family.compare !== "items") return {};
  const lists = card.choices.flatMap((c) => c.fields ?? []).filter((f) => f.kind === "ticks");
  return record(lists.map((f): [string, InterviewValue] => [f.key, { yes: [], no: f.options.map((o) => o.id).sort(cmp) }]));
}

/** `~/…` for a path in the home folder: interview.json is committed, and the name of an account stands in the path. */
const homeShort = (p: string, home: string | undefined): string => {
  const above = `${trimEndSlashes(home ?? "")}/`;
  return above !== "/" && p.startsWith(above) ? `~/${p.slice(above.length)}` : p;
};

/** Where an error of one answer goes. */
type Err = (at: string, message: string) => void;

const squash = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
const same = (a: string, b: string): boolean => squash(a) === squash(b);
/** One value says the same as another: a text whatever its spaces and letter case, key code whatever its order. */
function sameValue(a: InterviewSuggestion["value"] | InterviewValue, b: InterviewValue): boolean {
  if (typeof a === "string" || typeof b === "string") return typeof a === "string" && typeof b === "string" && same(a, b);
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const pins = (list: readonly unknown[]): string => JSON.stringify(list.map((x) => ((e) => `${e.path}\u0000${e.name ?? ""}`)(x as KeyCodeEntry)).sort(cmp));
  return pins(a) === pins(b);
}
const linesOf = (text: string): string[] => [...new Set(text.split(/\r?\n/).map((l) => l.trim()))].filter(Boolean);
const tickedIn = (v: InterviewValue | undefined, id: string): boolean => v !== undefined && typeof v !== "string" && isTicks(v) && v.yes.includes(id);
const textIn = (v: InterviewValue | undefined): string => (typeof v === "string" ? v : "");
/** What a refusal repeats of a text: cut, and nothing of one that looks like a secret (a piece of it would not look like one any more). */
const shown = (s: string): string => (secretIn(s.slice(0, 1000)) !== null ? "(not shown)" : s.length > 80 ? `${s.slice(0, 80)}…` : s);
/** A quoted name in a sentence of dp. */
const quoted = (s: string): string => `“${shown(s)}”`;

// Everything but the line feed and the tab: a terminal acts on these, and JSON tools choke on some.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
/** Columns and fields that say what passes along a line. */
const SAYS_WHAT: ReadonlySet<string> = new Set(["label", "what"]);
/** Columns whose one-word text could be the value of a secret with the first column as its name. */
const MEANINGS: ReadonlySet<string> = new Set(["what", "about", "means"]);

/** The checks of one save's values. `code` is made once, on the first path. */
class Values {
  #code: CodeLook | { problem: string } | null = null;
  constructor(private readonly m: MergeInput) {}

  /** Why a text may not be committed, as a sentence. */
  secret(text: string, at: string, err: Err): boolean {
    const why = text ? secretIn(text) : null;
    if (why) err(at, fill(TEXTS.secret, { why }));
    return why !== null;
  }

  /** The path, cleaned, or null with an error: inside the code folder, not hidden, not closed, and there. `top`: "." may be the whole folder. */
  path(given: string, at: string, err: Err, { top = false, file = false } = {}): string | null {
    const rel = cleanRel(given);
    const no = (message: string): null => {
      err(at, message);
      return null;
    };
    if (rel === null) return no(`${quoted(given)} must be a path inside the code folder.`);
    if (rel === "") return top ? "." : no(`${quoted(given)} is the whole code folder. Name a file or a folder in it.`);
    if (isHidden(rel)) return no(`${quoted(given)} is a hidden path (a name that starts with a dot).`);
    if (rel.length > INTERVIEW_LIMITS.path) return no(`A path can have at most ${INTERVIEW_LIMITS.path} characters.`);
    if (this.secret(rel, at, err)) return null;
    if (!this.m.code) return rel;
    this.#code ??= this.m.code();
    if ("problem" in this.#code) return no(`dp cannot look at ${quoted(rel)} now: ${this.#code.problem}`);
    // First, so the answer never says whether a closed file is there.
    const closed = this.#code.closed(rel);
    if (closed) return no(`${quoted(rel)} is not opened: ${closed}.`);
    const kind = this.#code.kind(rel);
    if (!kind) return no(`${quoted(rel)} is not in the code folder.`);
    return file && kind !== "file" ? no(`${quoted(rel)} is a folder. Name a file.`) : rel;
  }

  files(list: readonly InterviewFileRef[] | undefined, at: string, err: Err): InterviewFileRef[] {
    return (list ?? []).flatMap((f, i): InterviewFileRef[] => {
      const fat = pointer(at, i);
      if ("code" in f) {
        const rel = this.path(f.code, pointer(fat, "code"), err);
        return rel === null ? [] : [{ code: rel }];
      }
      const name = lineBreaksAsSpaces(f.name);
      const problem = localPathProblem(f.local, name ? `the file ${quoted(name)}` : "the file");
      if (problem) err(pointer(fat, "local"), problem);
      if (!name) err(pointer(fat, "name"), "The file needs a name.");
      this.secret(f.local, pointer(fat, "local"), err);
      this.secret(name, pointer(fat, "name"), err);
      return [{ local: homeShort(f.local, this.m.home), name }];
    });
  }

  /** A note or a context: several lines, as typed. */
  prose(text: string | undefined, at: string, err: Err): string {
    const t = (text ?? "").replace(/\r\n?/g, "\n").trim();
    if (CONTROL.test(t)) err(at, "This holds a control character.");
    this.secret(t, at, err);
    return t;
  }

  /** One text of a field or a column. */
  text(given: string, f: { label: string; max: number; key: string }, lines: boolean, at: string, err: Err): string {
    const t = lines ? given.replace(/\r\n?/g, "\n").trim() : lineBreaksAsSpaces(given);
    if (t.length > f.max) err(at, `${quoted(f.label)} can have at most ${f.max} characters.`);
    else if (CONTROL.test(t)) err(at, `${quoted(f.label)} holds a control character.`);
    else if (SAYS_WHAT.has(f.key) && isUses(t)) err(at, TEXTS.notUses);
    else this.secret(t, at, err);
    return t;
  }

  /** What to call an option that is not offered: as its question does, else what its ID holds. */
  private gone(ref: string): string {
    const id = ref.replace(/^card:/, "");
    const card = this.m.plan.sections.flatMap((s) => s.cards).find((c) => c.id === id);
    return shown(card?.name ?? (familyOf(id) ? thingWords(id) : id.replace(/^(?:el|new):/, "")));
  }

  /** The ID of an option that is offered, or a typed one. */
  option(given: string, from: { options: readonly InterviewOption[]; typed?: string; max?: number; label: string }, at: string, err: Err): string {
    if (from.options.some((o) => o.id === given)) return given;
    if (from.typed === undefined || !given.startsWith("new:")) {
      err(at, fill(TEXTS.optionGone, { label: this.gone(given) }));
      return "";
    }
    const text = this.text(given.slice(4), { label: from.label, max: from.max ?? 200, key: "" }, false, at, err);
    if (!text) {
      err(at, fill(TEXTS.empty, { label: from.typed }));
      return "";
    }
    // The person typed what stands in the list: it is that one, not a second thing of the same name.
    const there = from.options.find((o) => slugify(o.label) !== "element" && slugify(o.label) === slugify(text));
    return there ? there.id : `new:${text}`;
  }

  /**
   * The value of a field, whole: what the page left out comes from the prefill. undefined: there is none. `taken`: the text is
   * the card's own, the prefill or an offer.
   */
  field(f: FilledField, given: unknown, at: string, err: Err, card: string): { value?: InterviewValue; taken?: true } {
    const missing = (): Record<string, never> => {
      if (f.required) err(at, fill(TEXTS.empty, { label: f.label }));
      return {};
    };
    const wrong = (what: string): Record<string, never> => {
      err(at, `${quoted(f.label)} must be ${what}.`);
      return {};
    };
    switch (f.kind) {
      case "text": {
        if (given !== undefined && typeof given !== "string") return wrong("text");
        const value = this.text(given ?? f.value ?? "", f, f.lines !== undefined, at, err);
        // A prefill a person emptied is stored empty: left out, it would come back.
        if (!value) return f.required ? missing() : f.value ? { value } : {};
        return [f.value ?? "", ...(f.offers ?? []).map((o) => o.text)].some((t) => same(t, value)) ? { value, taken: true } : { value };
      }
      case "pick": {
        if (given !== undefined && typeof given !== "string") return wrong("one of the list");
        const id = given ?? f.value ?? "";
        if (!id) return f.required ? missing() : f.value ? { value: "" } : {};
        const value = this.option(id, f, at, err);
        return value ? { value } : {};
      }
      case "ticks": {
        if (given !== undefined && !(isObj(given) && strings(given.yes) && (given.no === undefined || strings(given.no)) && Object.keys(given).every((k) => k === "yes" || k === "no")))
          return wrong('two lists, "yes" and "no"');
        const g = given as Partial<InterviewTicks> | undefined;
        const most = f.options.length + ROWS_MAX;
        // Before each is looked up: a body of 5 MB can hold a million.
        if ([g?.yes, g?.no].some((l) => (l?.length ?? 0) > most)) {
          err(at, `${quoted(f.label)} has too many entries.`);
          return {};
        }
        const yes = [...new Set((g?.yes ?? f.value ?? []).map((id) => this.option(id, f, at, err)))].filter(Boolean);
        for (const id of g?.no ?? []) if (this.option(id, f, at, err) && g?.yes?.includes(id)) err(at, `${quoted(id)} is in both lists.`);
        if (!yes.length && f.required) return missing();
        // Everything that was shown is decided: an item that comes later is in neither list, and is asked about.
        return {
          value: {
            yes: yes.sort(cmp),
            no: f.options
              .map((o) => o.id)
              .filter((id) => !yes.includes(id))
              .sort(cmp),
          },
        };
      }
      case "each": {
        if (given !== undefined && !isObj(given)) return wrong("one choice for each");
        const g = given ?? {};
        const items = new Set(f.items.map((i) => i.id));
        for (const k of Object.keys(g)) if (!items.has(k)) err(at, fill(TEXTS.optionGone, { label: shown(k) }));
        return {
          value: record(
            f.items.map((i): [string, string] => {
              const v = own(g, i.id) ?? f.value;
              const known = f.options.some((o) => o.id === v);
              if (!known) err(pointer(at, i.id), fill(TEXTS.optionGone, { label: shown(String(v)) }));
              return [i.id, known ? (v as string) : f.value];
            }),
          ),
        };
      }
      case "rows": {
        if (given === undefined) return missing();
        if (!Array.isArray(given) || !given.every(isObj)) return wrong("a list of rows");
        if (given.length > f.max) return wrong(`at most ${f.max} rows`);
        const rows = given.flatMap((row, i) => this.row(f.columns, row, pointer(at, i), err, card));
        return rows.length ? { value: rows } : missing();
      }
      case "keyCode": {
        if (given === undefined || (Array.isArray(given) && !given.length)) return missing();
        if (!Array.isArray(given)) return wrong("a list of files");
        if (given.length > f.max) return wrong(`at most ${f.max} entries`);
        let entries: KeyCodeEntry[];
        try {
          entries = cleanKeyCode(given, [], f.paths);
        } catch (e) {
          if (!(e instanceof ModelError)) throw e;
          err(at, e.message);
          return {};
        }
        entries.forEach((e, i) => {
          this.path(e.path, pointer(pointer(at, i), "path"), err, { file: true });
          for (const k of ["name", "note"] as const) this.secret(e[k] ?? "", pointer(pointer(at, i), k), err);
        });
        return { value: entries };
      }
    }
  }

  /** One row, its columns in the order of the field; none when every column is empty. */
  private row(columns: readonly InterviewColumn<InterviewOption[]>[], given: Record<string, unknown>, at: string, err: Err, card: string): Record<string, string>[] {
    for (const k of Object.keys(given)) if (!columns.some((c) => c.key === k)) err(pointer(at, k), `"${k}" is not known here.`);
    const texts = columns.map((c) => own(given, c.key) ?? "");
    if (texts.every((t) => typeof t === "string" && !t.trim())) return [];
    const row = record(
      columns.flatMap((c, i): [string, string][] => {
        const cat = pointer(at, c.key);
        const t = texts[i];
        if (typeof t !== "string") {
          err(cat, `${quoted(c.label)} must be text.`);
          return [];
        }
        let value = t.trim();
        if (value) {
          if (c.options) value = this.option(value, { ...c, options: c.options }, cat, err);
          else if (c.key === "path") value = this.path(value, cat, err, { top: card.startsWith("c2:") }) ?? "";
          else if (c.key === "paths")
            value = value
              .split(",")
              .map((p) => p.trim())
              .filter(Boolean)
              .flatMap((p) => this.path(p, cat, err) ?? [])
              .join(", ");
          else value = this.text(value, c, false, cat, err);
          return value ? [[c.key, value]] : [];
        }
        if (c.required) err(cat, fill(TEXTS.empty, { label: c.label }));
        return [];
      }),
    );
    const first = columns[0]!.key;
    // "DB_PASSWORD" and "hunter2" pass one by one. Only for a single word: "Credentials: login data of a partner" is no secret.
    for (const k of MEANINGS) if (k !== first && row[k] && row[first] && !/\s/.test(row[k])) this.secret(`${row[first]}: ${row[k]}`, pointer(at, k), err);
    const ends = endsProblem(
      columns.flatMap((c) => (c.key === "from" || c.key === "to" ? (c.options ?? []) : [])),
      row,
      quoted,
    );
    if (ends) err(pointer(at, "to"), ends);
    if (row.by && !row.what && standingOf(card)?.key === "tools") err(pointer(at, "what"), TEXTS.whatPasses);
    return [row];
  }
}

// ---------------------------------------------------------------- the answers that go to the intake

/** The value of a card of step 1 that has one text of the intake as its place. */
const INTAKE_TEXT: Readonly<Record<string, { value: string; field: string; get: (i: Intake) => string; set: (i: Intake, text: string) => void }>> = {
  "about:name": { value: "name", field: "system.name", get: (i) => i.system.name, set: (i, t) => void (i.system.name = t) },
  "about:purpose": { value: "purpose", field: "system.purpose", get: (i) => i.system.purpose, set: (i, t) => void (i.system.purpose = t) },
  "about:audience": { value: "audience", field: "audience", get: (i) => i.audience, set: (i, t) => void (i.audience = t) },
  "about:owner": { value: "owner", field: "ownership", get: (i) => i.ownership, set: (i, t) => void (i.ownership = t) },
  "about:runtime": { value: "where", field: "runtime", get: (i) => i.runtime, set: (i, t) => void (i.runtime = t) },
  // One line for each.
  "about:repos": { value: "repos", field: "scope.otherRepos", get: (i) => i.scope.otherRepos.join("\n"), set: (i, t) => void (i.scope.otherRepos = linesOf(t)) },
};

const RUNS_IN: Readonly<Record<string, string>> = { cloud: "In a cloud", own: "On our own servers", laptop: "Only on a laptop or desktop" };

/** The intake fields (`system.purpose`) whose text dp or the repository wrote (`taken`): they are no typed text for the review. */
export function takenIntake(file: InterviewFile): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [card, { value, field }] of Object.entries(INTAKE_TEXT)) if (own(file.answers, card)?.taken?.[value]) out.add(field);
  return out;
}

/** `InterviewAnswer.of` of a step 1 answer whose text was `taken`: the text it put into the intake, which stands nowhere else. Read as `same` reads it, so other spaces do not make it the person's. */
const textMark = (text: string): string => sha1(squash(text)).slice(0, 12);

/**
 * Whether the intake still holds the text of dp or the repository that this answer took. A person can have written another one
 * on the intake's own form since. An answer without a mark counts as if it did: such a text must never pass for a typed one (COD-03).
 */
function stillTaken(card: string, a: InterviewAnswer | undefined, intake: Intake): boolean {
  const place = own(INTAKE_TEXT, card);
  return place !== undefined && a?.taken?.[place.value] !== undefined && (a.of === undefined || a.of === textMark(place.get(intake)));
}

/** A folder as an entry of `scope.exclude`. A name with no "/" would match at any depth, so it says that it means the top one. */
const folderGlob = (folder: string): string => (folder.includes("/") ? folder : `${folder}/**`);

/** Adds globs to a closed list. Each is held to the intake's own rules, so the error can name the line. */
function addGlobs(list: string[], globs: readonly string[], fail: (message: string) => void): string[] {
  const added: string[] = [];
  for (const glob of globs) {
    const { intake, errors } = parseIntake({ mustNotOpen: [glob] });
    const clean = intake.mustNotOpen[0];
    let compiles = clean !== undefined;
    try {
      if (clean !== undefined) compileGlob(clean);
    } catch {
      compiles = false;
    }
    if (errors.length || clean === undefined || !compiles) fail(`${quoted(glob)} ${errors[0]?.message ?? "cannot be used"}.`);
    else if (!list.includes(clean)) added.push(clean);
  }
  list.push(...added);
  return added;
}

/** What an answer to `c1:dep` makes known in every scan, or null. One that was rejected in the review since still does: only the draft is without it. */
export function knownBy(card: string, a: Pick<InterviewAnswer, "choice" | "values"> | undefined): KnownPackage | null {
  const ref = familyOf(card);
  if (ref?.family.key !== "c1:dep" || !(a?.choice === "system" || a?.choice === REJECTED_IN_REVIEW) || !tickedIn(a.values?.remember, "yes")) return null;
  const system = textIn(a.values?.name);
  return system ? { card, ecosystem: ref.parts.ecosystem!, name: ref.parts.name!, system, category: textIn(a.values?.category) || OTHER_CATEGORY } : null;
}

/** The intake's entry that knows exactly this package. */
const entryOf = (intake: Intake, k: KnownPackage): number =>
  intake.services.findIndex((s) => {
    const lists = Object.entries(s.match);
    return lists.length === 1 && lists[0]![0] === k.ecosystem && lists[0]![1]?.length === 1 && lists[0]![1][0] === k.name;
  });

/** The "yes" dp gave for the card of the system when a package was made known (`withKnown`), which has the time of that answer. null: none, or somebody answered there since. */
function twinOf(answers: ReadonlyMap<string, InterviewAnswer>, k: KnownPackage): { id: string; answer: InterviewAnswer } | null {
  const id = cardIds.system(k.system);
  const answer = answers.get(id);
  return answer && answer.at === answers.get(k.card)?.at && (answer.choice === "yes" || answer.choice === REJECTED_IN_REVIEW) ? { id, answer } : null;
}

/** Takes the twin away before the answer behind it goes or changes. While another package says the same of the system, it is that one's. */
function dropTwin(answers: Map<string, InterviewAnswer>, k: KnownPackage): void {
  const twin = twinOf(answers, k);
  if (!twin) return;
  const other = [...answers].find(([card, a]) => card !== k.card && a.choice === "system" && knownBy(card, a)?.system === k.system)?.[1];
  if (other) answers.set(twin.id, { ...twin.answer, by: other.by, at: other.at });
  else answers.delete(twin.id);
}

/** The intake forgets a package again. An entry a person changed there since is theirs, and stays. */
function forgetPackage(intake: Intake, k: KnownPackage): void {
  const i = entryOf(intake, k);
  const s = intake.services[i];
  if (s && s.system === k.system && s.category === k.category && s.archType === undefined) intake.services.splice(i, 1);
}

/** What the interview may put into the intake for one answer. Returns the values that now stand there, so interview.json does not repeat them. */
function toIntake(card: string, a: { choice: string; values: Record<string, InterviewValue> }, intake: Intake, fail: (field: string, message: string) => void, closed: string[]): string[] {
  const { choice, values } = a;
  const text = own(INTAKE_TEXT, card);
  if (card === "about:runtime") {
    const [how, where] = [own(RUNS_IN, choice), textIn(values.where)];
    if (how) text!.set(intake, where ? `${how}: ${where}` : how);
    return ["where"];
  }
  if (text) {
    text.set(intake, textIn(values[text.value]));
    return [text.value];
  }
  switch (card) {
    case "about:depth":
      if (choice === "c1" || choice === "c2") intake.depth = choice;
      // "Plus the parts inside them" is no less than someone chose who wanted the code level too.
      if (choice === "c3" && intake.depth !== "c4") intake.depth = "c3";
      return [];
    case "about:glossary":
      if (choice === "set")
        for (const r of values.terms as Record<string, string>[]) {
          const there = intake.glossary.find((g) => same(g.term, r.term!));
          if (there) there.means = r.means!;
          else intake.glossary.push({ term: r.term!, means: r.means! });
        }
      return ["terms"];
    case "about:closed":
      if (choice === "yes") closed.push(...addGlobs(intake.mustNotOpen, linesOf(textIn(values.globs)), (m) => fail("globs", m)));
      return ["globs"];
    case "about:exclude":
      if (choice === "yes") closed.push(...addGlobs(intake.scope.exclude, linesOf(textIn(values.folders)), (m) => fail("folders", m)));
      return ["folders"];
    case "about:folders": {
      const folders = (values.folders ?? {}) as Record<string, string>;
      const leave = Object.keys(folders).filter((k) => folders[k] === "leave");
      closed.push(...addGlobs(intake.scope.exclude, leave.map(folderGlob), (m) => fail("folders", m)));
      // Only the intake says that a folder is left out completely: with the entry taken away there, the folder is asked about again.
      values.folders = record(Object.entries(folders).filter(([, v]) => v !== "leave"));
      return Object.keys(values.folders).length ? [] : ["folders"];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------- one save

/** An answer as it is compared: who gave it and when is not part of it. */
const answered = (a: InterviewAnswer): string => JSON.stringify({ ...answerData(a), all: undefined, by: undefined, at: undefined });
const intakeText = (i: Intake): string => JSON.stringify(intakeData(i));

/** At most `max` characters, never half of one. */
const cut = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, /[\uD800-\uDBFF]/.test(s[max - 1]!) ? max - 1 : max));

/** The element an `el:` card is about, for the checklist. */
function targetOf(card: string): CommentTarget | undefined {
  const object = familyOf(card)?.parts.object;
  return object?.startsWith("el:") ? { type: "element", id: object.slice(3) } : undefined;
}

/** One save on top of the stored answers. Checks every value against the card's field, sets `of`, `taken`, `all`, `by` and `at`. */
export function mergeInterview(file: InterviewFile, save: InterviewSave, m: MergeInput): MergeResult {
  const errors: FieldError[] = [];
  const err: Err = (at, message) => void errors.push({ pointer: at, message });
  const check = new Values(m);
  const cards = new Map<string, { card: InterviewCard; section: InterviewSection }>(m.plan.sections.flatMap((section) => section.cards.map((card) => [card.id, { card, section }] as const)));
  const answers = new Map(Object.entries(file.answers));
  const context = new Map(Object.entries(file.context));
  let intake = m.intake;
  const [skipped, closed, known]: [MergeResult["skipped"], string[], KnownPackage[]] = [[], [], []];

  /** Why a card takes no answer now, or null. */
  const shut = (at: { card: InterviewCard; section: InterviewSection } | undefined): string | null => {
    if (!at) return TEXTS.noSuchCard;
    const { id, state, waiting, level } = at.section;
    if (id === BMO_SECTION) return TEXTS.onChecklist;
    if (state === "final") return fill(TEXTS.levelFinal, { level: (level ?? "").toUpperCase() });
    if (state !== "open") return waiting ?? TEXTS.noSuchCard;
    return at.card.state === "inModel" ? TEXTS.changeInModel : null;
  };

  /** What BMO suggests for a card now. */
  const suggested = new Map<string, InterviewSuggestion[]>();
  for (const x of m.suggestions ?? []) suggested.set(x.card, [...(suggested.get(x.card) ?? []), x]);

  /**
   * Whose text a value is, when no person typed it: dp's (a prefill or an offer; that comes first), or BMO's: one it suggests now,
   * one this answer took from it before (its file can be gone or replaced by now), or one the page says it filled in. The last can
   * only make a text count for less, so a page may say it.
   */
  const takenFrom = (
    card: InterviewCard,
    f: FilledField,
    value: InterviewValue,
    ofCard: boolean,
    stored: InterviewAnswer | undefined,
    input: Pick<InterviewAnswerInput, "filled">,
  ): "scan" | "bmo" | null => {
    if ((f.kind !== "text" && f.kind !== "keyCode") || value === "") return null;
    const found = isFromBmo(familyOf(card.id)?.family.key);
    if (ofCard && !found) return "scan";
    // Such a card proposes nothing of dp's. Once it is answered its fields hold that answer, and only `taken` tells whose text it is.
    const proposed = ofCard && !stored?.bmo;
    const before = stored?.taken?.[f.key] === "bmo" && stored.values?.[f.key] !== undefined && sameValue(stored.values[f.key]!, value);
    const now = suggested.get(card.id)?.some((x) => x.field === f.key && sameValue(x.value, value));
    const named = f.key === "name" && stored?.bmo?.kind === "object" && sameValue(stored.bmo.name, value);
    return proposed || before || now || named || input.filled?.includes(f.key) ? "bmo" : null;
  };

  /** The note repeats what BMO says of this card. */
  const isNoteOfBmo = (card: InterviewCard, note: string, stored: InterviewAnswer | undefined, input: Pick<InterviewAnswerInput, "filled">): boolean => {
    if (input.filled?.includes("note") || (stored?.taken?.note === "bmo" && same(stored.note ?? "", note))) return true;
    if (suggested.get(card.id)?.some((x) => sameValue(x.value, note))) return true;
    if (!isFromBmo(familyOf(card.id)?.family.key)) return false;
    if (stored?.bmo) return Object.entries(stored.values ?? {}).some(([k, v]) => stored.taken?.[k] === "bmo" && sameValue(v, note));
    return card.choices.flatMap((c) => c.fields ?? []).some((f) => f.kind === "text" && f.value !== undefined && same(f.value, note));
  };

  /** Checks one answer and puts it in place. With an error nothing changes. */
  const answer = (there: { card: InterviewCard; section: InterviewSection }, input: Omit<InterviewAnswerInput, "of">, at: string, all: boolean, fail: Err): void => {
    // The options are the ones the page showed.
    const card = filledCard(there.card, there.section.lists);
    let ok = true;
    const no: Err = (p, message) => {
      ok = false;
      fail(p, message);
    };
    const stored = answers.get(card.id);
    const values: Record<string, InterviewValue> = {};
    const taken: Record<string, "scan" | "bmo"> = {};
    // A page that was open while a part went into another one sends the name it had.
    const chosen = there.card.choices.find((c) => c.key === input.choice);
    const given = chosen && input.values ? picksNow(fieldsAsked(there.card, chosen), input.values, there.section.lists, m.plan.listedAs.get(there.section.id)!) : (input.values ?? {});
    const vat = pointer(at, "values");
    if (input.choice === DONT_KNOW) {
      if (Object.keys(given).length) no(vat, "“I don't know” takes no values.");
    } else {
      const choice = card.choices.find((c) => c.key === input.choice);
      if (!choice) return no(pointer(at, "choice"), TEXTS.notOffered);
      const fields = fieldsAsked(card, choice);
      for (const k of Object.keys(given)) if (!fields.some((f) => f.key === k)) no(pointer(vat, k), `"${k}" is not known here.`);
      for (const f of fields) {
        const v = check.field(f, own(given, f.key), pointer(vat, f.key), no, card.id);
        if (v.value === undefined) continue;
        values[f.key] = v.value;
        const whose = takenFrom(there.card, f, v.value, v.taken === true, stored, input);
        if (whose) taken[f.key] = whose;
      }
      if (!choice.fields?.length) Object.assign(values, noneOf(card));
    }
    const note = check.prose(input.note, pointer(at, "note"), no);
    const files = check.files(input.files, pointer(at, "files"), no);
    const bmo = input.choice === "yes" ? fromBmo(card.id, m.plan.proposals.get(card.id)) : null;
    if (bmo) {
      for (const t of bmo.kind === "object" ? [bmo.name, ...(bmo.codePaths ?? [])] : []) check.secret(t, at, no);
      // A quote is only a help to look: one that holds a value nobody may commit goes without a word.
      if (bmo.cites) bmo.cites = bmo.cites.filter((c) => secretIn(c.kind === "file" ? `${c.path}\n${c.text ?? ""}` : c.fact) === null);
    }
    if (!ok) return;
    if (note && isNoteOfBmo(there.card, note, stored, input)) taken.note = "bmo";

    // ---- what goes to the intake
    const next = structuredClone(intake);
    const closing: string[] = [];
    const place = own(INTAKE_TEXT, card.id);
    if (input.choice !== DONT_KNOW) {
      const inIntake = toIntake(card.id, { choice: input.choice, values }, next, (f, message) => no(pointer(vat, f), message), closing);
      // The page shows what the intake holds as a prefill too. A person may have typed it there: then it is theirs, not the scan's.
      if (place && place.get(intake) && same(place.get(intake), place.get(next))) {
        const was = stillTaken(card.id, stored, intake) ? stored!.taken![place.value] : undefined;
        delete taken[place.value];
        if (was) taken[place.value] = was;
        else if (input.filled?.includes(place.value)) taken[place.value] = "bmo";
      }
      for (const k of inIntake) delete values[k];
    } else if (stillTaken(card.id, stored, intake)) place!.set(next, "");
    const [was, is] = [knownBy(card.id, stored), knownBy(card.id, { choice: input.choice, values })];
    if (was && was.system !== is?.system) forgetPackage(next, was);
    if (is) {
      const entry = { match: { [is.ecosystem]: [is.name] }, system: is.system, category: is.category };
      const i = entryOf(next, is);
      if (i >= 0) next.services[i] = entry;
      else next.services.push(entry);
    }
    if (!ok) return;
    const moved = intakeText(next) !== intakeText(intake);
    const { errors: bad } = moved ? parseIntake(intakeData(next)) : { errors: [] };
    if (bad.length) return no(at, fill(TEXTS.intakeErrors, { errors: intakeErrorText(bad) }));

    // ---- the answer
    const made: InterviewAnswer = { choice: input.choice, by: m.who, at: m.now };
    if (Object.keys(values).length) made.values = values;
    if (Object.keys(taken).length) made.taken = taken;
    if (note) made.note = note;
    if (files.length) made.files = files;
    // The cards of step 1 are held against nothing, and the standing questions have the same mark always.
    // Nor is what BMO found: its card is made from the answer, which has what the card showed. Any other answer than "yes" holds the choice alone.
    if (familyOf(card.id)?.family.level !== null && card.of !== "-" && !isFromBmo(familyOf(card.id)?.family.key)) made.of = card.of;
    else if (place && taken[place.value]) made.of = textMark(place.get(next));
    if (all) made.all = true;
    if (bmo) made.bmo = bmo;
    if (moved) intake = next;
    closed.push(...closing);
    if (is) known.push(is);
    // The same answer to a card that is asked again is given anew: only its time tells the build so.
    if (!stored || moved || card.state === "changed" || answered(there.card.answer ?? stored) !== answered(made)) {
      // With another name or kind, the next scan asks something else: `withKnown` answers that.
      if (was) dropTwin(answers, was);
      answers.set(card.id, made);
    }
  };

  /** An answer goes, and what dp wrote elsewhere for it. A text a person typed stays in the intake, and so does everything closed. */
  const takeAway = (id: string): void => {
    const stored = answers.get(id);
    const next = structuredClone(intake);
    const was = knownBy(id, stored);
    if (was) {
      forgetPackage(next, was);
      // Taken away in "Answers without a question", it says nothing of the system, which can be there by another package.
      if (cards.has(id)) dropTwin(answers, was);
    }
    if (stillTaken(id, stored, intake)) own(INTAKE_TEXT, id)!.set(next, "");
    if (intakeText(next) !== intakeText(intake)) intake = next;
    answers.delete(id);
  };

  for (const [id, input] of Object.entries(save.answers ?? {})) {
    const at = pointer("/answers", id);
    const there = cards.get(id);
    if (familyOf(id)?.family.key === "check:") {
      err(at, TEXTS.onChecklist);
      continue;
    }
    if (input === null && !there) {
      takeAway(id);
      continue;
    }
    const why = shut(there);
    if (why) err(at, why);
    else if (input === null) takeAway(id);
    else if (input.of !== there!.card.of) err(pointer(at, "of"), TEXTS.stale);
    else answer(there!, input, at, false, err);
  }
  for (const [id, of] of Object.entries(save.approve ?? {})) {
    if (Object.hasOwn(save.answers ?? {}, id)) continue; // answered on its own in the same save
    const there = cards.get(id);
    let why = shut(there);
    if (!why && !(there!.card.backed && there!.card.choices.length)) why = TEXTS.notBacked;
    // Someone answered it meanwhile: their answer is not written over by a list.
    if (!why && (of !== there!.card.of || there!.card.state !== "open")) why = TEXTS.stale;
    if (!why) answer(there!, { choice: there!.card.choices[0]!.key }, "", true, (_at, message) => void (why ??= message));
    if (why) skipped.push({ id, why });
  }
  for (const [id, given] of Object.entries(save.context ?? {})) {
    const at = pointer("/context", id);
    if (given && (id === BMO_SECTION || !m.plan.sections.some((s) => s.id === id))) {
      err(at, id === BMO_SECTION ? TEXTS.bmoNoContext : TEXTS.noSuchCard);
      continue;
    }
    const text = check.prose(given?.text, pointer(at, "text"), err);
    const files = check.files(given?.files, pointer(at, "files"), err);
    if (!text && !files.length) {
      context.delete(id);
      continue;
    }
    const made: InterviewContext = { text, ...(files.length ? { files } : {}), by: m.who, at: m.now };
    const was = context.get(id);
    if (!was || JSON.stringify({ ...contextData(was), by: 0, at: 0 }) !== JSON.stringify({ ...contextData(made), by: 0, at: 0 })) context.set(id, made);
  }

  // ---- the checklist: what nobody knows, and what somebody knows by now
  const checklist: MergeResult["checklist"] = { add: [], gone: [] };
  for (const id of new Set([...Object.keys(save.answers ?? {}), ...Object.keys(save.approve ?? {})])) {
    const [before, after] = [own(file.answers, id)?.choice === DONT_KNOW, answers.get(id)?.choice === DONT_KNOW];
    if (before === after || !onChecklist(id)) continue;
    if (before) checklist.gone.push(id);
    else {
      const target = targetOf(id);
      checklist.add.push({ key: id, text: cut(cards.get(id)!.card.question, 500), ...(target ? { target } : {}) });
    }
  }
  const notes = closed.length ? [`dp leaves this out from now on: ${closed.join(", ")}. A new scan also leaves it out of the counts.`] : [];
  return { errors, file: { ...file, answers: record(answers), context: record(context) }, intake, skipped, notes, checklist, known };
}

/**
 * The answers after a scan that knows a package by what a person said of it ("know this package in every scan"). Its question gives
 * way to the one about the system, which has its answer already. What they said next, of the line and in words, moves to the cards of
 * the system. Where somebody gave an answer there, the newer one stays. A line only BMO found that ends at the package ends at the
 * system, unless what the package became is on main: that is the end then, whatever it is called by now. `plan` and `model`: made from
 * that scan.
 */
export function movedToSystems(file: InterviewFile, plan: InterviewPlan, model: InterviewModel): InterviewFile {
  const cards = new Map(plan.sections.flatMap((s) => s.cards.map((c) => [c.id, c] as const)));
  const answers = new Map(Object.entries(file.answers));
  const onMain = new Set(model.elements.map((e) => e.id));
  const ends = new Map<string, InterviewEnd>();
  for (const [id, a] of Object.entries(file.answers)) {
    const system = cards.has(id) ? undefined : knownBy(id, a)?.system;
    if (!system) continue;
    const to = cardIds.system(system);
    if (cards.has(to) && !onMain.has(own(file.made, id) ?? "")) ends.set(`card:${id}`, `card:${to}`);
    const [line, about] = [answers.get(cardIds.line(id)), answers.get(cardIds.about(id))];
    const asked = cards.get(cardIds.line(to));
    const given = asked && answers.get(asked.id);
    if (asked && line && (!given || given.at < line.at)) {
      answers.set(asked.id, { ...line, of: asked.of });
      answers.delete(cardIds.line(id));
    }
    const there = answers.get(to);
    const description = textIn(about?.values?.description);
    const from = about?.taken?.description;
    // On main the system's own card writes nothing any more, and "I don't know" is no text: both go to the card that asks for it.
    const described = cards.get(cardIds.about(to));
    if (described && about && !answers.has(described.id) && (!description || cards.get(to)?.state === "inModel")) {
      answers.set(described.id, { ...about, of: described.of });
      answers.delete(cardIds.about(id));
      continue;
    }
    if (there?.choice !== "yes" || !description || (textIn(there.values?.description) && there.taken?.description !== "scan")) continue;
    // Whose text it is goes with it: dp's own words do not become the person's by moving.
    const { description: _scan, ...others } = there.taken ?? {};
    const note = !there.note && about!.note ? about!.note : undefined;
    const taken = { ...others, ...(from ? { description: from } : {}), ...(note !== undefined && about!.taken?.note ? { note: about!.taken.note } : {}) };
    const { taken: _taken, ...rest } = there;
    answers.set(to, {
      ...rest,
      values: { ...there.values, description },
      ...(Object.keys(taken).length ? { taken } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(!there.files && about!.files ? { files: about!.files } : {}),
    });
    answers.delete(cardIds.about(id));
  }
  for (const [id, a] of answers) {
    if (a.bmo?.kind !== "line") continue;
    const { from, to } = a.bmo;
    if (ends.has(from) || ends.has(to)) answers.set(id, { ...a, bmo: { ...a.bmo, from: ends.get(from) ?? from, to: ends.get(to) ?? to } });
  }
  return { ...file, answers: record(answers) };
}

/** The cards with this answer now: that of a package can be with its system since a scan (`movedToSystems`), and a review made before has the old ID. */
function nowAt(answers: ReadonlyMap<string, InterviewAnswer>, id: string): string[] {
  const ref = familyOf(id);
  const on = ref?.family.key === "c1:~line" ? cardIds.line : ref?.family.key === "~about" ? cardIds.about : null;
  const system = on && knownBy(ref!.parts.object!, answers.get(ref!.parts.object!))?.system;
  const moved = system ? on(cardIds.system(system)) : id;
  return moved === id || !answers.has(moved) ? [id] : answers.has(id) ? [id, moved] : [moved];
}

/** These cards, and what dp answered itself for a package known in every scan: that is rejected with it, or the next scan would bring it back. */
const withTwins = (answers: ReadonlyMap<string, InterviewAnswer>, cards: readonly string[]): Set<string> =>
  new Set([...cards.flatMap((id) => nowAt(answers, id)), ...cards.flatMap((id) => ((k) => (k && twinOf(answers, k)?.id) ?? [])(knownBy(id, answers.get(id))))]);

/** The answers with these cards set to "rejected in the review": no card offers that choice, so each is asked again and never built. */
export function withRejected(file: InterviewFile, cards: readonly string[], who: string | null, now: string): InterviewFile {
  const answers = new Map(Object.entries(file.answers));
  for (const id of withTwins(answers, cards)) {
    if (!id || id.length > INTERVIEW_LIMITS.cardId) continue; // from a review file: such a card cannot be stored, so it has no answer either
    const given = answers.get(id);
    // Rejected twice, the first answer is still the one that was given.
    if (given?.choice === REJECTED_IN_REVIEW) continue;
    const no = { choice: REJECTED_IN_REVIEW, by: who, at: now };
    if (!given) {
      answers.set(id, { ...no, was: null });
      continue;
    }
    // What was typed stays, so the page can show it again.
    const { choice, by, at, all, ...rest } = given;
    answers.set(id, { ...rest, ...no, was: { choice, by, at, ...(all ? { all } : {}) } });
  }
  return { ...file, answers: record(answers) };
}

/** The answers with those back that a review rejected on these cards: what a person accepts after all is as it was. One given since then stays. */
export function withoutRejection(file: InterviewFile, cards: readonly string[]): InterviewFile {
  const answers = new Map(Object.entries(file.answers));
  for (const id of withTwins(answers, cards)) {
    const a = answers.get(id);
    if (a?.choice !== REJECTED_IN_REVIEW || a.was === undefined) continue;
    const { was, all: _all, ...rest } = a;
    if (was) answers.set(id, { ...rest, ...was });
    else answers.delete(id);
  }
  return { ...file, answers: record(answers) };
}

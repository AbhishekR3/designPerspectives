/**
 * The review report of a static export (PRO-18, Wave 21): what will leave the machine, shown before anything is
 * written, and the secret check that refuses an export.
 *
 * Everything is computed from what will actually be exported: the temporary project that materialise.ts made (with
 * the `--without` choices already applied) and the files the export would write. The answers are read back from the
 * data files themselves, so the counts and the lists describe the bytes, not the project on disk. An export as one file is made
 * from the same files, so all of this is the same for both forms; only the last line differs (`forOneFile`).
 *
 * The secret check runs `secretIn` (COD-03's rules, src/assistant/redact.ts) over every text field of the exported
 * model, each named stably, then over every string inside the data files as a backstop. Any hit refuses the export
 * unless the person names that field with `--allow-secret-looking`. Only field names and reasons are ever shown,
 * never the value.
 *
 * With `--with attachments` (Wave 21b) the list of attached files says of each whether it is in the export, and why not. What a text file
 * says goes through the same check, by itself: its field is named by what is in it (`attachment:<the first 12 letters of its sha256>`), so a
 * file that changes has to be allowed again, and an allowed file explains no hit anywhere else. (12 letters guard against a mistake, not
 * against a person who makes two files with the same start.) A text file that holds a folder of
 * this computer is listed under "Local paths" and does not refuse the export. dp cannot look inside images, PDF files and Office files,
 * and the report says so.
 *
 * The report is data, with no word of a command in it: `formatReport` adds the options for the terminal, and `factsOf` is the report as the
 * page gets it (Wave 38b), without where the export is written.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { secretIn } from "../assistant/redact.js";
import { DECISION_FILE_RE, DECISIONS_DIR } from "../core/decisions.js";
import { isReferenceFile, referencePath } from "../core/reference.js";
import type { Project } from "../core/project.js";
import { allViews, type Element, type Relationship as WsRelationship } from "../core/workspace.js";
import { buildIndex, slugify, splitTech } from "../core/modelEdits.js";
import { isObj } from "../core/util.js";
import { matchesNothing } from "../core/visibility.js";
import { builtFor } from "../shared/hidingWords.js";
import { LOGOS_ANSWER } from "../shared/logos.js";
import { isRuleId, ruleDef } from "../shared/rules.js";
import {
  ATTACHMENT_TYPE_INFO,
  type AppState,
  type AttachmentRef,
  type ChecklistResponse,
  type CommentList,
  type Decision,
  type ExportConcern,
  type ExportCounts,
  type ExportData,
  type ExportFacts,
  type ExportLeftOut,
  type ExportMeta,
  type ExportSecret,
  type FindingsResponse,
  type LocalAttachment,
  type MetricsResponse,
  type ReferenceListResponse,
  type StoredAttachment,
} from "../shared/types.js";
import type { AsRole } from "./asRole.js";
import { MAIL_BYTES, sizeWords } from "./limits.js";
import { folderFinder, isStoredFilePath, localPathsInExtra, readLazy, type AttachedFiles, type LocalFolder } from "./snapshot.js";
import type { LeftOutRows, SeenVersion } from "./materialise.js";
import { EXISTS_NOW, EXPORT_WITH, NOT_AVAILABLE_YET, type ExportChoices, type WithName, type WithoutName } from "./options.js";

// ---------------------------------------------------------------- the report's shape

export type SecretHit = ExportSecret;

/** The report as the command has it: what the page gets (`factsOf`), and where the export is written, in which form, and what the person allowed. */
export interface ExportReport extends Omit<ExportFacts, "project" | "refused" | "largeForMail"> {
  project: string;
  out: string;
  secrets: { refused: SecretHit[]; allowed: SecretHit[]; allowNotFound: string[] };
  /** A folder, or one file (`--single-file`). */
  form: "folder" | "file";
  files: number;
  /** For a folder: SHA-256 over the sorted lines `<relPath>\0<sha256 hex of the bytes>\n` of every file the export writes. For one file: the SHA-256 of its bytes. */
  hash: string;
}

export interface ReportInput {
  /** The temporary project (materialise.ts), with the choices applied. */
  project: Project;
  /** Every file the export writes, by relative path. */
  files: ReadonlyMap<string, Buffer>;
  meta: ExportMeta;
  choices: ExportChoices;
  /** The role named with --as, and what it sees of the version (null: all of it). */
  role: AsRole | null;
  seen: SeenVersion | null;
  /** The field names given with --allow-secret-looking. */
  allow: readonly string[];
  /** The folder, or with `--single-file` the file, that is written, as shown to the person. */
  out: string;
  /** What of the design reviews was left out (materialise.ts). */
  leftOutRows: LeftOutRows;
  /** The stored files (`--with attachments`); null without them. */
  attached: AttachedFiles | null;
  /** The folders of this computer to look for in the text files. */
  folders: readonly LocalFolder[];
}

// ---------------------------------------------------------------- reading the data files back

const INDEX_RE = /^window\.__DP_EXPORT__ = ([\s\S]*);\n$/;

/** The answers the data files hold, by API path (`/state`, `/diagrams/<key>`), and the meta of `data/index.js`. Left out unread: a stored file, which is no answer, and the logos, which are dp's own and say nothing of the project. */
export function readAnswers(files: ReadonlyMap<string, Buffer>): { meta: ExportMeta; answers: Map<string, unknown> } {
  const index = files.get("data/index.js");
  const m = index ? INDEX_RE.exec(index.toString("utf8")) : null;
  if (!m) throw new Error("The export has no readable data/index.js.");
  const data = JSON.parse(m[1]!) as ExportData;
  const answers = new Map<string, unknown>(Object.entries(data.answers));
  for (const [rel, buf] of files) {
    if (!rel.startsWith("data/") || rel === "data/index.js") continue;
    const lazy = readLazy(buf);
    if (!lazy) throw new Error(`The export's ${rel} is not a data file it can read.`);
    if (!isStoredFilePath(lazy.apiPath) && lazy.apiPath !== LOGOS_ANSWER) answers.set(lazy.apiPath, JSON.parse(lazy.json.toString("utf8")));
  }
  return { meta: data.meta, answers };
}

// ---------------------------------------------------------------- the content hash

const sha256 = (b: Buffer | string): string => crypto.createHash("sha256").update(b).digest("hex");
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** SHA-256 over the sorted lines `<relPath>\0<sha256 hex>\n`: the same files give the same hash. */
export function contentHash(files: ReadonlyMap<string, Buffer>): string {
  const lines = [...files.keys()].sort(byText).map((rel) => `${rel}\0${sha256(files.get(rel)!)}\n`);
  return sha256(lines.join(""));
}

// ---------------------------------------------------------------- the secret check

interface Named {
  field: string;
  text: string;
}

/** Every string inside `value`, with its path: an array item with a string `id` or `key` is named by it, else by its index. */
function walkStrings(value: unknown, at: string, visit: (at: string, text: string) => void): void {
  // With a list of its own, not by calling itself: a JSON text can be nested deeper than calls can be. The last one added is next.
  const todo = [{ value, at }];
  for (let next = todo.pop(); next; next = todo.pop()) {
    const { value, at } = next;
    if (typeof value === "string") {
      if (value) visit(at, value);
    } else if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) {
        const x: unknown = value[i];
        const id = isObj(x) ? (typeof x.id === "string" && x.id ? x.id : typeof x.key === "string" && x.key ? x.key : null) : null;
        todo.push({ value: x, at: `${at}[${id ?? i}]` });
      }
    } else if (isObj(value)) for (const [k, x] of Object.entries(value).reverse()) todo.push({ value: x, at: `${at}.${k}` });
  }
}

/** The strings of a field's text: the text, and the string leaves when it holds JSON (a dp.* property). */
function piecesOf(text: string): string[] {
  const out = [text];
  const t = text.trim();
  if (t.startsWith("[") || t.startsWith("{")) {
    try {
      walkStrings(JSON.parse(t), "", (_at, s) => out.push(s));
    } catch {
      /* not JSON: the text alone */
    }
  }
  return out;
}

/** Every text field of the exported model, named stably (see the file header). */
export function namedTexts(project: Project, answers: ReadonlyMap<string, unknown>): Named[] {
  const out: Named[] = [];
  const add = (field: string, text: unknown) => {
    if (typeof text === "string" && text) out.push({ field, text });
  };
  const props = (prefix: string, p: Record<string, string> | null | undefined) => {
    for (const [k, v] of Object.entries(p ?? {})) add(`${prefix}.${k}`, v);
  };
  const ws = project.workspace;
  add("workspace.name", ws.name);
  add("workspace.description", ws.description);
  props("workspace", ws.properties);

  const idx = buildIndex(ws);
  const plain = (prefix: string, o: Element | WsRelationship) => {
    for (const f of ["name", "description", "technology", "url", "tags", "location"] as const) add(`${prefix}.${f}`, (o as unknown as Record<string, unknown>)[f]);
    props(prefix, o.properties);
  };
  for (const el of idx.elements.values()) plain(`element:${el.id}`, el);
  for (const r of idx.relationships.values()) plain(`relationship:${r.id}`, r);
  for (const v of allViews(ws)) {
    add(`view:${v.key}.title`, v.title);
    add(`view:${v.key}.description`, v.description);
    props(`view:${v.key}`, v.properties);
    for (const rv of v.relationships ?? []) add(`view:${v.key}.${rv.order ? `step${rv.order}` : rv.id}.description`, rv.description);
  }

  // The decision files as they are (every field of a record is in its text).
  const ddir = path.join(project.dir, DECISIONS_DIR);
  let names: string[] = [];
  try {
    names = fs.readdirSync(ddir).sort(byText);
  } catch {
    /* none */
  }
  for (const name of names) if (DECISION_FILE_RE.test(name)) add(`decision:${name}`, fs.readFileSync(path.join(ddir, name), "utf8"));

  // The reference notes as they are.
  const rdir = referencePath(project.root);
  let refs: string[] = [];
  try {
    refs = fs.readdirSync(rdir).sort(byText);
  } catch {
    /* none */
  }
  for (const name of refs) if (isReferenceFile(name)) add(`reference:${name}`, fs.readFileSync(path.join(rdir, name), "utf8"));

  const comments = answers.get("/comments") as CommentList | undefined;
  for (const t of comments?.threads ?? []) {
    const { replies, ...thread } = t;
    walkStrings(thread, "", (_at, s) => add(`comment:${t.id}`, s));
    for (const r of replies ?? []) walkStrings(r, "", (_at, s) => add(`comment:${t.id}.${r.id}`, s));
  }
  const checklist = answers.get("/checklist") as ChecklistResponse | undefined;
  for (const item of checklist?.items ?? []) walkStrings(item, "", (_at, s) => add(`checklist:${item.id}`, s));

  walkStrings(project.sidecar, "sidecar", add);
  return out;
}

/** How much of a hash stands for something in the report. */
const HASH_SHOWN = 12;

/** The field that is a thing's own name, with its ID: an element, a diagram, and what the settings of the project list (a lens). */
const OWN_NAME = /^(?:element:(.+)\.name|view:(.+)\.title|sidecar\.\w+\[(.+)\]\.name)$/s;
/** From this length on, an ID can be the cut start of a name. */
const CUT_ID = 60;

/**
 * The IDs that were made from a name that looks like a secret: "password: hunter2" gives the ID "password-hunter2", which looks like none any more and
 * says as much. The file of a decision or a reference note has its title as its name, cut at its end, and the title stands in it as a heading.
 */
function idsOfSecrets(named: readonly Named[], looksSecret: (text: string) => boolean): string[] {
  const out: string[] = [];
  for (const { field, text } of named) {
    const own = OWN_NAME.exec(field);
    const file = /^(?:decision:\d+-|reference:)(.+)\.md$/s.exec(field);
    const id = own?.slice(1).find((x) => x !== undefined) ?? file?.[1];
    if (!id) continue;
    const names = own ? [text] : text.split("\n").flatMap((l) => (l.startsWith("# ") ? [l.slice(2).trim()] : []));
    // The number that makes an ID its own ("-2") stands behind the cut.
    const start = id.replace(/-\d+$/, "");
    const fits = (slug: string): boolean => id.includes(slug) || ((!!file || start.length >= CUT_ID) && slug.startsWith(start));
    if (names.some((name) => name && fits(slugify(name)) && looksSecret(name))) out.push(id);
  }
  return out;
}

/**
 * The name of a field as the report says it. An element that was named like a secret can have it as its ID, and so in the name of each of its
 * fields: a part of a hash stands there then, the same in every run, so that the field can still be allowed by its name. `unsaid`: see `idsOfSecrets`.
 */
function sayable(field: string, unsaid: readonly string[]): string {
  const tells = (part: string): boolean => secretIn(part) !== null || unsaid.some((id) => part.includes(id));
  if (!tells(field)) return field;
  // What it is a field of stays: an element, or a list of the project's settings ("sidecar.lenses.hidden-….name").
  const list = /^sidecar\.\w+(?=\[)/.exec(field)?.[0];
  const kind = /^[a-z]+:/.exec(field)?.[0] ?? (list && !tells(list) ? `${list}.` : "");
  const [end = ""] = /\.[^.]*$/.exec(field) ?? [];
  const last = tells(end) ? "" : end;
  return `${kind}hidden-${sha256(field.slice(0, field.length - last.length)).slice(0, HASH_SHOWN)}${last}`;
}

/**
 * The secret-looking values in what will be exported: the named fields first, then every string of the data files.
 * A data string that a flagged named field explains (one holds the other) is not listed again.
 */
export function findSecrets(named: readonly Named[], answers: ReadonlyMap<string, unknown>, meta: ExportMeta): SecretHit[] {
  const memo = new Map<string, string | null>();
  const check = (text: string): string | null => {
    let r = memo.get(text);
    if (r === undefined) {
      r = secretIn(text);
      memo.set(text, r);
    }
    return r;
  };
  const unsaid = idsOfSecrets(named, (text) => check(text) !== null);
  const hits = new Map<string, string>();
  /** Which text each name stands for. */
  const textOf = new Map<string, string>();
  /** Two texts can have one name (steps of a flow that run side by side, the texts of a comment). Each that is flagged has its own, so that no tick lets two go. */
  const fieldOf = ({ field, text }: Named): string => {
    const said = sayable(field, unsaid);
    let name = said;
    for (let n = 2; textOf.has(name) && textOf.get(name) !== text; n++) name = `${said}#${n}`;
    textOf.set(name, text);
    return name;
  };
  const flagged: string[] = [];
  for (const n of named) {
    // The text, and each string inside it when it holds JSON: a multi-line value is one line in its JSON text.
    // Only the pieces that are flagged themselves explain a data string: a harmless piece ("JSON") would explain too much.
    const pieces = piecesOf(n.text).filter((p) => check(p) !== null);
    if (!pieces.length) continue;
    hits.set(fieldOf(n), check(pieces[0]!)!);
    flagged.push(...pieces);
  }
  const explained = (s: string) => flagged.some((p) => p.includes(s) || s.includes(p));
  const backstop = (at: string, s: string) => {
    const why = check(s);
    if (!why || explained(s)) return;
    hits.set(fieldOf({ field: `data:${at}`, text: s }), why);
  };
  walkStrings(meta, "meta", backstop);
  for (const key of [...answers.keys()].sort(byText)) walkStrings(answers.get(key), key, backstop);
  return [...hits].map(([field, reason]) => ({ field, reason }));
}

/** The start of the field name of a text file. */
const FILE_FIELD = "attachment:";

/** The secret-looking text files among the stored ones. `called`: what the reason calls the file. */
function secretFiles(held: AttachedFiles["held"], called: (hash: string) => string): SecretHit[] {
  const starts = new Map<string, number>();
  for (const { hash } of held) starts.set(hash.slice(0, HASH_SHOWN), (starts.get(hash.slice(0, HASH_SHOWN)) ?? 0) + 1);
  return held.flatMap(({ hash, text }) => {
    const piece = text === null ? undefined : piecesOf(text).find((p) => secretIn(p) !== null);
    if (piece === undefined) return [];
    // Two files whose hashes start alike get their whole hash: a name never lets two files through.
    const start = hash.slice(0, HASH_SHOWN);
    return [{ field: `${FILE_FIELD}${starts.get(start) === 1 ? start : hash}`, reason: `the attached file ${called(hash)} ${secretIn(piece)}` }];
  });
}

// ---------------------------------------------------------------- counts and lists

/** The order the answers are read in for the attached files: the model, its diagrams, the decisions, the comments, the rest. */
const ANSWER_RANK = (k: string): number => (k === "/state" ? 0 : k.startsWith("/diagrams/") ? 1 : k === "/decisions" ? 2 : k === "/comments" ? 3 : 4);

/**
 * Every attached file the answers list (an `attachments` list anywhere in them: elements, relationships, diagrams and
 * flows, decisions, comment threads and replies), each once: a stored file by its sha256, a file on someone's computer by
 * its path. The model's files first, then the diagrams', the decisions' and the comments' (ANSWER_RANK), each as listed.
 */
export function attachmentsIn(answers: ReadonlyMap<string, unknown>): AttachmentRef[] {
  const seen = new Map<string, AttachmentRef>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        if (k !== "attachments" || !Array.isArray(x)) walk(x);
        else
          for (const a of x) {
            if (!isObj(a) || typeof a.name !== "string") continue;
            const key = typeof a.hash === "string" ? a.hash : typeof a.local === "string" ? `local:${a.local}` : null;
            if (key && !seen.has(key)) seen.set(key, a as unknown as AttachmentRef);
          }
      }
  };
  for (const key of [...answers.keys()].sort((a, b) => ANSWER_RANK(a) - ANSWER_RANK(b) || byText(a, b))) walk(answers.get(key));
  return [...seen.values()];
}

const KIND_LABEL: Record<string, [string, string]> = {
  person: ["person", "people"],
  softwareSystem: ["software system", "software systems"],
  container: ["container", "containers"],
  component: ["component", "components"],
};
const KIND_ORDER = ["person", "softwareSystem", "container", "component"];

const HIDDEN = "(hidden: it looks like a secret)";

/** A value as the report shows it: one line, at most 60 characters, and never a value that looks like a secret. */
function shown(value: string): string {
  if (secretIn(value)) return HIDDEN;
  const one = value.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 57)}...` : one;
}

/** What a row is about, whole: a name that looks like a secret is not said here either. */
const called = (name: string): string => (secretIn(name) ? HIDDEN : name);

const EMAIL = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i;

/** One part of `mayNotLeave`: its first five rows, or the first `most`. */
function list(
  heading: string,
  items: string[],
  leaveOut: WithoutName | null,
  { about = null, stays = null, most = 5 }: Partial<Pick<ExportConcern, "about" | "stays">> & { most?: number } = {},
): ExportConcern {
  return { heading, count: items.length, examples: items.slice(0, most), about, leaveOut, stays };
}

const ATTACHED_FILES = "Attached files";

/** How many attached files are listed when they are in the export: whoever passes it on should see which files go with it. */
const ATTACHED_SHOWN = 50;

const isStored = (a: AttachmentRef): a is StoredAttachment => "hash" in a;

const onSomeonesComputer = (a: LocalAttachment): string => `${shown(a.name)}: on someone's computer, ${a.pathRemoved ? `file name ${shown(a.local)} only` : shown(a.local)}`;

/** What the report says of the attached files. `listed`: those the answers list (`attachmentsIn`); `attached`: null when none is in the export. */
function attachedPart(listed: readonly AttachmentRef[], attached: AttachedFiles | null) {
  const refs = new Map(listed.filter(isStored).map((a) => [a.hash, a]));
  const held = new Map((attached?.held ?? []).map((f) => [f.hash, f]));
  /** A file by its name; one that is only shown or linked in a text has none, so by the start of its hash. */
  const called = (hash: string): string => {
    const ref = refs.get(hash);
    return ref ? shown(ref.name) : hash.slice(0, HASH_SHOWN);
  };
  const withSize = (hash: string): string => {
    const [ref, file] = [refs.get(hash), held.get(hash)];
    const what = ref || !file ? "" : `${file.type === "text" ? "a text file" : ATTACHMENT_TYPE_INFO[file.type].label} shown or linked in a text, `;
    const bytes = file?.size ?? ref?.size;
    return `${called(hash)} (${bytes === undefined ? "shown or linked in a text" : what + sizeWords(bytes)})`;
  };
  if (!attached) {
    const rows = listed.map((a) => (isStored(a) ? withSize(a.hash) : onSomeonesComputer(a)));
    return { called, count: rows.length, figures: null, list: list(ATTACHED_FILES, rows, "local-paths", { about: "Listed by name and size: the files themselves are not in the export." }) };
  }
  // In the order of the answers, then those that are only shown or linked in a text.
  const all = [...new Set([...refs.keys(), ...held.keys(), ...attached.missing, ...attached.changed])];
  const changed = new Set(attached.changed);
  const missing = all.filter((hash) => !held.has(hash) && !changed.has(hash));
  const rowsOf = (hashes: readonly string[], says: string): string[] => hashes.map((hash) => `${withSize(hash)}: ${says}`);
  const local = listed.flatMap((a) => (isStored(a) ? [] : [`${onSomeonesComputer(a)}: not in the export`]));
  // What is not in the export although it was asked for comes first.
  const rows = [
    ...rowsOf(missing, "NOT in the export, this version does not hold it (missing)"),
    ...rowsOf(
      all.filter((hash) => changed.has(hash)),
      "NOT in the export, it is no longer the file that was attached (changed outside dp, or by git: line endings, Git LFS)",
    ),
    ...rowsOf(
      all.filter((hash) => held.has(hash)),
      "in the export",
    ),
    ...local,
  ];
  const says = held.size
    ? {
        about:
          "The files are in the export as they are. dp cannot look inside images, PDF files and Office files: open those yourself before you pass the export on. A photo can carry where and when it was taken.",
        stays: "It does not change what is inside a file.",
      }
    : { about: "None of the files is in the export." };
  return {
    called,
    count: rows.length,
    figures: { held: held.size, bytes: attached.held.reduce((n, f) => n + f.size, 0), missing: missing.length, changed: changed.size, local: local.length },
    list: list(ATTACHED_FILES, rows, "local-paths", { ...says, most: ATTACHED_SHOWN }),
  };
}

const WITHOUT_WORDS: Record<WithoutName, string> = {
  notes: "notes on elements and relationships (the files attached to them stay listed: they are not notes)",
  decisions: "decision records",
  comments: "comments, their authors and the files attached to them",
  costs: "cost lines",
  links: "links",
  owners: "owners",
  addresses: "run addresses",
  "local-paths": "the folders in the path text of local file links (only the file names stay)",
  library: "the library (the reference notes)",
  keycode: "key code",
  findings: "findings and acknowledgements",
  contracts: "contracts, and what was checked of them",
};

const WITH_WORDS: Record<WithName, string> = {
  attachments: "the attached files themselves: the page lists them by name only",
  code: "code files from the code folder",
  checklist: "the checklist",
  "import-review": "the import review data",
  "bmo-runs": "the assistant's runs",
  metrics: "the Metrics page: the figures of the model",
};

export const NEVER_EXPORTED = ["the .dp/ folder (settings, sessions, testing state, the assistant's settings)", "credentials", "users and role assignments", "drafts", "sign-in data"];

/** What of the design reviews is not in the export, and what was made from it and is. */
function leftOutOfReviews({ draftReviews, rows, followUps, comments, bmoWords }: LeftOutRows): { out: string[]; stillIn: ExportLeftOut["stillIn"] } {
  const out: string[] = [];
  const stillIn: ExportLeftOut["stillIn"] = [];
  if (draftReviews) out.push(`${plural(draftReviews, "design review")} of drafts: drafts are never exported`);
  if (rows) out.push(`${plural(rows, "row")} of design reviews with the title of a finding, a reference note or a decision that is left out`);
  if (followUps) out.push(`${plural(followUps, "follow-up")} made from these rows of design reviews`);
  if (comments)
    stillIn.push({
      what: `${plural(comments, "comment")} made from rows of design reviews about something that is left out (a draft, a finding, a reference note or a decision): they can repeat it`,
      leaveOut: "comments",
    });
  if (bmoWords) stillIn.push({ what: `${plural(bmoWords, "task or comment", "tasks and comments")} made from BMO's answers: they can repeat what you leave out`, leaveOut: null });
  return { out, stillIn };
}

/** Who the export is for, and what it leaves out for them. The report is read by the person who exports, who has every file: it is not in the export. */
function audienceLines({ role, seen }: Pick<ReportInput, "role" | "seen">): string[] {
  if (!role) return ['No role has a "Cannot see" list: everything in the model is in the export.'];
  const out = [`Exported as ${role.name} (${role.id}).`];
  if (!role.rule || !seen) {
    out.push(
      role.hiding
        ? 'Nothing is on the "Cannot see" list of that role, so it sees everything in the model.'
        : 'No role of this project has a "Cannot see" list, so that role sees everything in the model.',
    );
    return out;
  }
  const { real, hidden } = seen.view;
  const idx = buildIndex(real.workspace);
  const gone = (ids: Iterable<string>, of: ReadonlySet<string>): number => [...ids].filter((id) => of.has(id)).length;
  const decisions = gone(
    real.decisions.map((d) => d.file),
    hidden.decisions,
  );
  out.push(
    builtFor(role.name),
    `It cannot see: ${role.rule.cannotSee.join(", ")}.`,
    `Left out for it: ${plural(gone(idx.elements.keys(), hidden.elements), "element")}, ${plural(gone(idx.relationships.keys(), hidden.relationships), "relationship")}, ${plural(decisions, "decision")}, and what is only about them.`,
  );
  const nothing = matchesNothing(real.workspace, role.rule.cannotSee);
  if (nothing.length) out.push(`Matches nothing in this version, so it leaves nothing out: ${nothing.join(", ")}.`);
  out.push("dp leaves out objects, not words: a comment, a note or a document in which somebody wrote about them stays as it is.", "People who have the repository can still read every file in it.");
  return out;
}

/** The report of an export, from the temporary project and the files that will be written. */
export function buildReport(input: ReportInput): ExportReport {
  const { answers } = readAnswers(input.files);
  const state = answers.get("/state") as AppState;
  const comments = (answers.get("/comments") as CommentList | undefined)?.threads ?? [];
  const checklist = answers.get("/checklist") as ChecklistResponse | undefined;
  const reference = answers.get("/reference") as ReferenceListResponse | undefined;
  const decisions = (answers.get("/decisions") as Decision[] | undefined) ?? [];
  const metrics = answers.get("/metrics") as MetricsResponse | undefined;
  const meta = input.meta;

  const byKind = new Map<string, number>();
  for (const e of state.elements) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);
  const kinds = [...KIND_ORDER.filter((k) => byKind.has(k)), ...[...byKind.keys()].filter((k) => !KIND_ORDER.includes(k)).sort(byText)];
  const byStatus = new Map<string, number>();
  for (const d of state.decisions) {
    const s = d.error ? "could not be read" : d.status;
    byStatus.set(s, (byStatus.get(s) ?? 0) + 1);
  }

  // What commonly should not leave the team.
  const name = new Map(state.elements.map((e) => [e.id, called(e.name)]));
  const relName = (r: { sourceId: string; destinationId: string; description: string }) => `${name.get(r.sourceId) ?? r.sourceId} -> ${name.get(r.destinationId) ?? r.destinationId}`;
  const authors = new Map<string, number>();
  const count = (a: string | undefined) => {
    if (a) authors.set(a, (authors.get(a) ?? 0) + 1);
  };
  for (const t of comments) {
    count(t.author);
    count(t.resolvedBy);
    for (const r of t.replies ?? []) count(r.author);
  }
  // Who set the stars of a rating (MOD-14): each name once.
  const raters = [...new Set(state.elements.flatMap((e) => e.characteristics.flatMap((r) => (typeof r.by === "string" && r.by ? [r.by] : []))))].sort(byText);
  const cur = state.costSettings?.currency ?? "";
  const costs = state.elements.flatMap((e) => e.cost.map((c) => `${name.get(e.id)}: ${shown(c.item)} ${c.monthly}${cur ? ` ${cur}` : ""}/month`));
  const sensitive = [
    ...state.elements.flatMap((e) => e.sensitive.map((s) => `${name.get(e.id)}: ${shown(s.item)} (${s.level})`)),
    ...state.relationships.flatMap((r) => r.sensitive.map((s) => `${relName(r)}: ${shown(s.item)} (${s.level})`)),
  ];
  const data = state.elements.flatMap((e) =>
    (e.data ?? []).map((d) => `${name.get(e.id)}: ${shown(d.name)} (${[d.kind, d.owner ? `owner ${shown(d.owner)}` : "", d.sensitive ? "sensitive" : ""].filter(Boolean).join(", ")})`),
  );
  const addresses = state.elements.filter((e) => e.runUrl).map((e) => `${name.get(e.id)}: ${shown(e.runUrl)}`);
  const links = [
    ...state.elements.flatMap((e) => e.links.map((l) => `${name.get(e.id)}: ${shown(l.label ? `${l.label} ${l.url}` : l.url)}`)),
    ...state.elements.filter((e) => e.url).map((e) => `${name.get(e.id)}: ${shown(e.url)}`),
    ...[...buildIndex(input.project.workspace).relationships.values()]
      .filter((r) => r.url)
      .map((r) => `${relName({ sourceId: r.sourceId, destinationId: r.destinationId, description: r.description ?? "" })}: ${shown(r.url ?? "")}`),
  ];
  const owners = state.elements.filter((e) => e.owner).map((e) => `${name.get(e.id)}: ${shown(e.owner)}${EMAIL.test(e.owner) ? " (looks like an e-mail address)" : ""}`);
  const emails = state.elements.filter((e) => e.owner && EMAIL.test(e.owner)).length;
  const listed = attachmentsIn(answers);
  const files = attachedPart(listed, input.attached);
  const folderIn = folderFinder(input.folders);
  const pathsInFiles = (input.attached?.held ?? []).flatMap(({ hash, text }) => {
    const folder = text === null ? null : folderIn(text);
    return folder ? [`Attached file ${files.called(hash)}: its text holds the path of ${folder}`] : [];
  });
  const localPaths = [
    ...decisions.flatMap((d) => [
      ...(d.links ?? []).filter((l) => l.kind === "local" && !l.pathRemoved).map((l) => `Decision ${d.id}: ${shown(l.target)}`),
      // Written as text in a section dp does not parse (kept as text; not cut when the file name only is chosen, so it is listed as it is)
      ...localPathsInExtra(d).map((t) => `Decision ${d.id}: ${shown(t.slice(6))}`),
    ]),
    ...listed.flatMap((a) => ("local" in a && !a.pathRemoved ? [`Attached file ${shown(a.name)}: ${shown(a.local)}`] : [])),
    ...pathsInFiles,
  ];
  // Who acknowledged a finding, and why: what the findings answer holds (nothing with --without findings).
  const findings = answers.get("/findings") as FindingsResponse | undefined;
  const acknowledgements = (findings?.findings ?? []).flatMap((f) => {
    if (!f.acknowledged) return [];
    const t = f.target;
    const rel = t.type === "relationship" ? state.relationships.find((r) => r.id === t.id) : undefined;
    const view = t.type === "diagram" ? [...state.diagrams, ...state.flows].find((d) => d.key === t.id) : undefined;
    const about = t.type === "project" ? "The project" : rel ? relName(rel) : ((view && called(view.title)) ?? (t.type === "element" ? name.get(t.id) : undefined) ?? t.id);
    return [`${about}: ${f.acknowledged.by ? `${shown(f.acknowledged.by)}: ` : ""}${shown(f.acknowledged.reason)}`];
  });
  // What a stranger would look for first: all of it can be read from the model too, but here it is a list.
  // A title names data and technologies, and each of those is looked at by itself too: a value can look like a secret only at its start.
  const named = [
    ...[...state.elements, ...state.relationships].flatMap((o) => [...o.sensitive.map((s) => s.item), ...splitTech(o.technology)]),
    ...state.elements.flatMap((e) => (e.data ?? []).map((d) => d.name)),
    ...state.relationships.flatMap((r) => r.dataAccess.map((a) => a.asset)),
  ];
  // The start is enough: a long one is cut in the title.
  const hidden = [...new Set(named.map((n) => n.trim()))].filter((n) => secretIn(n)).map((n) => n.slice(0, 40));
  const shownTitle = (title: string): string => (hidden.some((n) => title.includes(n)) ? HIDDEN : shown(title));
  const aboutSecurity = (findings?.findings ?? []).filter((f) => isRuleId(f.rule) && (ruleDef(f.rule).category === "security" || f.rule === "data/sensitive-readers")).map((f) => shownTitle(f.title));
  const mayNotLeave = [
    list("Acknowledgements", acknowledgements, "findings"),
    list("Findings about security and sensitive data", aboutSecurity, "findings"),
    list(
      "Comment authors",
      [...authors].map(([a, n]) => `${shown(a)}: ${n} comment${n === 1 ? "" : "s"}, replies or resolutions`),
      "comments",
    ),
    list("Names of people who set stars", raters.map(shown), null),
    list("Cost lines", costs, "costs"),
    list("Sensitive-data markers", sensitive, null),
    list("Data and its owners", data, null),
    list("Run addresses", addresses, "addresses"),
    list("Links", links, "links"),
    list("Owners", owners, "owners", { about: emails ? `${emails} look${emails === 1 ? "s" : ""} like an e-mail address.` : null }),
    list("Local paths", localPaths, "local-paths", {
      about: "A path can hold a user name.",
      stays: pathsInFiles.length ? "It does not change the text of an attached file." : null,
    }),
    files.list,
  ];

  const audience = { role: input.role?.name ?? null, lines: audienceLines(input) };

  const byChoice = [...input.choices.without].sort(byText).map((name) => ({ name, what: WITHOUT_WORDS[name] }));
  const byDefault: ExportLeftOut["byDefault"] = EXPORT_WITH.filter((n) => !input.choices.with.has(n)).map((n) => ({ what: WITH_WORDS[n], add: n, notYet: NOT_AVAILABLE_YET.includes(n) }));
  const always = (what: string): void => void byDefault.push({ what, add: null, notYet: false });
  always("the import review and the assistant's handoff files (architecture/import/)");
  if (state.relationships.some((r) => r.contracts.length)) always("what was checked of contracts, by whom, and whether they changed since: the export shows the reference of a contract only");
  const { out: ofReviews, stillIn } = leftOutOfReviews(input.leftOutRows);
  ofReviews.forEach(always);

  // The secret check: named fields, then every string of the data files, then the text files by themselves.
  const hits = [...findSecrets(namedTexts(input.project, answers), answers, meta), ...secretFiles(input.attached?.held ?? [], files.called)];
  const allow = new Set(input.allow);
  const refused = hits.filter((h) => !allow.has(h.field));
  const allowed = hits.filter((h) => allow.has(h.field));
  const allowNotFound = [...allow].filter((f) => !hits.some((h) => h.field === f)).sort(byText);

  let bytes = 0;
  for (const b of input.files.values()) bytes += b.length;
  return {
    project: meta.project,
    version: meta.ref,
    commit: meta.commit,
    date: meta.date,
    out: input.out,
    counts: {
      elements: kinds.map((k) => ({ label: (KIND_LABEL[k] ?? [k, k])[byKind.get(k) === 1 ? 0 : 1], count: byKind.get(k)! })),
      relationships: state.relationships.length,
      diagrams: state.diagrams.length,
      flows: state.flows.length,
      decisions: [...byStatus].sort(([a], [b]) => byText(a, b)).map(([status, n]) => ({ status, count: n })),
      notes: state.elements.filter((e) => e.notes).length + state.relationships.filter((r) => r.notes).length,
      commentThreads: comments.length,
      commentReplies: comments.reduce((a, t) => a + (t.replies?.length ?? 0), 0),
      referenceNotes: reference?.entries.length ?? 0,
      attachments: files.count,
      attachedFiles: files.figures,
      checklistItems: input.choices.with.has("checklist") ? (checklist?.summary.total ?? 0) : null,
      designReviews: input.choices.with.has("checklist") ? { reviews: checklist?.reviews.length ?? 0, rows: checklist ? checklist.items.length - checklist.summary.total : 0 } : null,
      measuredElements: metrics ? Object.values(metrics.levels).reduce((n, l) => n + l.rows.length, 0) : null,
    },
    mayNotLeave,
    audience,
    leftOut: { byChoice, byDefault, stillIn, never: [...NEVER_EXPORTED] },
    secrets: { refused, allowed, allowNotFound },
    form: "folder",
    files: input.files.size,
    bytes,
    hash: contentHash(input.files),
  };
}

/** The report of an export as one file, made from the report of the files that `page` holds. */
export const forOneFile = (report: ExportReport, page: Buffer): ExportReport => ({ ...report, form: "file", files: 1, bytes: page.length, hash: sha256(page) });

/** The report of an export as one file as the page gets it. */
export const factsOf = ({ project, version, commit, date, counts, mayNotLeave, audience, leftOut, secrets, bytes, hash }: ExportReport): ExportFacts => ({
  project: secretIn(project) ? null : project,
  version,
  commit,
  date,
  counts,
  mayNotLeave,
  audience,
  leftOut,
  refused: secrets.refused,
  bytes,
  largeForMail: bytes >= MAIL_BYTES,
  hash,
});

// ---------------------------------------------------------------- as text

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The line of the attached files under "In the export". */
function attachedLine({ attachments, attachedFiles: f }: ExportCounts): string {
  if (!attachments) return "0";
  if (!f) return `${attachments} (listed by name; the files themselves are not in the export)`;
  const others = [f.missing && `${f.missing} missing`, f.changed && `${f.changed} changed`, f.local && `${f.local} on someone's computer`].filter(Boolean);
  return `${attachments} (${plural(f.held, "file")} in the export, ${sizeWords(f.bytes)}${others.length ? `; not in it: ${others.join(", ")}` : ""})`;
}

/** How a kind of thing is left out with the command, and what there is to know about it. */
export function noteOf({ heading, about, leaveOut, stays }: ExportConcern): string {
  const them = leaveOut === "comments" ? "the comments" : "them";
  const names = heading === ATTACHED_FILES ? "the file names of paths on someone's computer" : "the file names";
  const how = leaveOut === null ? "There is no switch: change the model to leave them out" : `${leaveOut === "local-paths" ? `Keep only ${names}` : `Leave ${them} out`} with --without ${leaveOut}`;
  return `${about ? `${about} ` : ""}${how}${stays ? `; ${stays[0]!.toLowerCase()}${stays.slice(1)}` : "."}`;
}

/** What is left out, with the options of the command: by choice, and by default. */
export function leftOutLines({ byChoice, byDefault, stillIn }: ExportLeftOut): { byChoice: string[]; byDefault: string[] } {
  return {
    byChoice: byChoice.map(({ name, what }) => `--without ${name}: ${what}${EXISTS_NOW.includes(name) ? " left out" : ": nothing of this kind exists yet"}`),
    byDefault: [
      ...byDefault.map(({ what, add, notYet }) => (add === null ? what : `${what} (add with --with ${add}${notYet ? ": not available yet" : ""})`)),
      ...stillIn.map(({ what, leaveOut }) => `NOT left out: ${what}${leaveOut === null ? "" : `. Leave all ${leaveOut} out with --without ${leaveOut}`}`),
    ],
  };
}

/** The report as plain text for the terminal. */
export function formatReport(r: ExportReport): string {
  const out: string[] = [];
  const line = (s = "") => out.push(s);
  const version = r.version === "main" ? "the model on disk" : `${r.version}${r.commit ? ` (commit ${r.commit.slice(0, 12)})` : ""}`;
  const project = secretIn(r.project) ? "(name hidden: it looks like a secret)" : r.project;
  line(`Static export of "${project}": ${version}${r.date ? `, dated ${r.date}` : ", no date"}.`);
  line(`Into: ${r.out}`);
  line();
  line("In the export");
  const c = r.counts;
  line(`  Elements: ${c.elements.length ? c.elements.map((e) => `${e.count} ${e.label}`).join(", ") : "none"}`);
  line(`  Relationships: ${c.relationships}`);
  line(`  Diagrams: ${c.diagrams}; flows: ${c.flows}`);
  line(`  Decisions: ${c.decisions.length ? c.decisions.map((d) => `${d.count} ${d.status}`).join(", ") : "none"}`);
  line(`  Notes: ${c.notes}`);
  line(`  Comment threads: ${c.commentThreads} (${plural(c.commentReplies, "reply", "replies")})`);
  line(`  Reference notes: ${c.referenceNotes}`);
  line(`  Attached files: ${attachedLine(c)}`);
  if (c.checklistItems !== null) line(`  Checklist items: ${c.checklistItems}`);
  if (c.designReviews?.reviews) line(`  Design reviews: ${c.designReviews.reviews} (${plural(c.designReviews.rows, "row")})`);
  if (c.measuredElements !== null) line(`  Metrics: the figures of ${plural(c.measuredElements, "element")}`);
  line();
  line("Commonly should not leave the team");
  for (const m of r.mayNotLeave) {
    line(`  ${m.heading}: ${m.count}`);
    if (!m.count) continue;
    for (const e of m.examples) line(`    - ${e}`);
    if (m.count > m.examples.length) line(`    ... and ${m.count - m.examples.length} more`);
    line(`    ${noteOf(m)}`);
  }
  line();
  line("Who it is for");
  for (const l of r.audience.lines) line(`  ${l}`);
  line();
  line("Left out");
  const { byChoice, byDefault } = leftOutLines(r.leftOut);
  if (byChoice.length) {
    line("  By your choice:");
    for (const l of byChoice) line(`    - ${l}`);
  }
  line("  By default:");
  for (const l of byDefault) line(`    - ${l}`);
  line("  Never exported:");
  for (const l of r.leftOut.never) line(`    - ${l}`);
  line();
  line("Secret-looking values");
  if (!r.secrets.refused.length && !r.secrets.allowed.length) line("  None found.");
  for (const h of r.secrets.refused) line(`  - ${h.field}: ${h.reason}`);
  for (const h of r.secrets.allowed) line(`  - ${h.field}: ${h.reason} (allowed by you)`);
  for (const f of r.secrets.allowNotFound) line(`  ! --allow-secret-looking ${f}: no secret-looking value has that name`);
  if (r.secrets.refused.length) {
    line(`  The export is refused: change ${r.secrets.refused.length === 1 ? "that field" : "those fields"}, or name each one with --allow-secret-looking FIELD to export it as it is.`);
    if (r.secrets.refused.some((h) => h.field.startsWith(FILE_FIELD))) line("  An attached file is changed by attaching a new one in its place. Without --with attachments none is in the export.");
  }
  line();
  if (r.form === "folder") line(`Files: ${r.files} (${sizeWords(r.bytes)}); content hash ${r.hash}`);
  else {
    line(`One file (${sizeWords(r.bytes)}); SHA-256 of the file, as \`shasum -a 256\` gives it: ${r.hash}`);
    if (r.bytes >= MAIL_BYTES) line("Many mail servers refuse a message this large: pass the file on in another way.");
  }
  return out.join("\n") + "\n";
}

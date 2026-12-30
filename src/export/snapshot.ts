/**
 * The data of a static export (PRO-18, Wave 21): the answers the read-only UI asks for, taken from the real app.
 *
 * `buildSnapshot` builds the app on the temporary project materialise.ts made (`readOnly`, `noCode`) and asks it,
 * in process with `app.request()`, for every read the exported page needs: no second read path exists, so whatever
 * a route answers (and, from Wave 19, hides) is what the export holds. The answers are then cleaned by the tables
 * below and checked for local paths, and written as JavaScript files that set a global (a page opened from disk
 * cannot fetch):
 *
 *   data/index.js         window.__DP_EXPORT__ = {"format":1,"meta":…,"answers":{"/me","/hub","/state","/catalog",
 *                         "/comments","/checklist","/decisions","/notes","/findings","/metrics","/characteristics",
 *                         "/reference"},
 *                         "lazy":{"/diagrams/<key>":"data/d-<hex>.js","/reference/<slug>":"data/d-<hex>.js",…}};
 *   data/d-<hex16>.js     window.__DP_EXPORT__.answers["/diagrams/<key>"] = …;   one per diagram and flow, and one
 *                         per reference note ("/reference/<slug>"), where <hex16> is the first 16 hex digits of the
 *                         SHA-256 of the path
 *   data/d-<hex16>.js     window.__DP_EXPORT__.answers["/logos"] = {"<id>":{"box":…,"art":…},…};   the drawings of the logos of the technologies
 *                         that the answers name (logosNamed.ts); not there when none has one
 *   data/d-<hex16>.js     window.__DP_EXPORT__.answers["/attachments/<sha256>"] = {"mime":…,"base64":…};   one per stored file, only
 *                         with `--with attachments` (`ExportedFile`)
 *
 * An export as one file (`--single-file`, singleFile.ts) is made from the same files.
 *
 * Keys are the paths after `/api` as `ui/src/api.ts` sends them (the diagram key URI-encoded). The diagrams are those
 * `state.diagrams` and `state.flows` list, and every diagram one of them links to (drill-downs, breadcrumbs, connector
 * and code details) that the app can draw. The reference notes are the project's own (`architecture/reference/`, unless
 * `--without library`; no `/reference` answer when there are none); a hub's reference notes are never exported (one
 * project per export).
 *
 * `--without local-paths` (`localPaths: "name"`) keeps each decision's `local:` links with the file name only: `target`
 * becomes the last part of the path and `pathRemoved` is set, so the page shows a name, never a path. By default the
 * path text the person stored is kept, and the local-path guard lets exactly those strings through, at that one place
 * (`exemptLocalTargets`); any other local path still refuses the export.
 *
 * Findings (Wave 6): computed over the copy, with what needs code, stored files, a scan or the checklist marked as not
 * checked. No acknowledgement is listed as stale: a `--without` choice can make one look so. `--without findings` leaves
 * the answer out (and materialise.ts takes the acknowledgements out of the model).
 *
 * Metrics (Wave 7): the `/metrics` answer (the figures of the model) only with `--with metrics`. `/metrics/scan`, the figures of
 * the code scan, is never asked for.
 *
 * Characteristics (Wave 9): the `/characteristics` answer, the table of needed and current stars, is always there: it shows what
 * `/state` holds, who set the stars and when included. Nothing is compared in an export.
 *
 * Attached files (Wave 16a): the answers list them (`attachments` of the elements, relationships, diagrams and flows,
 * decisions, comment threads and replies) by name, type, size and when, but never who attached them (`withoutAttachers`). A file on
 * someone's computer (`local`) is listed by the path stored, which the guard lets through in that field only
 * (`mapLocalAttachments`); with `--without local-paths` it keeps the file name only and `pathRemoved` is set, as for a
 * decision's link. The file itself is never read.
 *
 * The stored files (Wave 21b): only with `--with attachments` (`attachments`). What is asked for is what the cleaned answers name, in an
 * `attachments` list or as `attachment:<sha256>` in a Markdown text (`storedFilesNamed`, `filesSeen` in core/attachmentRefs.ts), so a file that only something left out or hidden
 * names is not in the export, and nothing of it is. The app gives the bytes after checking them against the hash. One that it does not have is
 * `missing`, one that is not what its name says is `changed`; the export goes on without them and the report names them. The files are given
 * apart from the answers (`AttachedFiles`), because the checks of the answers' texts are not for them: base64 looks like a secret and can
 * hold a short path by chance. exportReport.ts looks into the text files by themselves.
 *
 * A role that cannot see something (`--as`, Wave 19): the app runs on the folder without the hidden parts, as that role (`AppOptions.viewAs`),
 * so nothing it reads there can name them. The answers that say something is wrong, missing or unused, `/findings` and `/checklist`, are asked
 * of the whole version instead with the hidden set beside it, as on the server, by the same routes: of the parts that are left they would say
 * untrue things, such as that nobody creates some data. So is `/comments`: only the whole version says which file a hidden part holds, and a
 * comment can be on a file.
 *
 * Same input, same bytes: no clock, no process counter, no absolute path. JSON keeps the key order the server gives
 * (deterministic; some objects are ordered maps, so keys are not sorted), with every "<" and U+2028/U+2029 escaped
 * so the same text can sit inside a <script> element.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { buildApp, onError, type ServerOptions } from "../server/app.js";
import { authorize } from "../server/auth.js";
import { registerChecklist } from "../server/routes/checklist.js";
import { registerComments } from "../server/routes/comments.js";
import { registerFindings } from "../server/routes/findings.js";
import type { Ctx } from "../server/routeContext.js";
import type { KeySource } from "../core/credentials.js";
import type {
  AttachmentRef,
  AppState,
  AttachmentType,
  CatalogEntry,
  CharacteristicsResponse,
  ChecklistResponse,
  CommentList,
  Decision,
  DecisionLink,
  Diagram,
  ExportData,
  ExportedFile,
  FindingsResponse,
  LocalAttachment,
  ExportMeta,
  HubInfo,
  MeResponse,
  MetricsResponse,
  NotesResponse,
  Permissions,
  ReferenceEntry,
  ReferenceListResponse,
} from "../shared/types.js";
import { attachmentRefsIn } from "../shared/markdown.js";
import { filesSeen } from "../core/attachmentRefs.js";
import { ATTACHMENT_TYPE_INFO, ATTACHMENT_TYPES, isAttachmentHash } from "../core/attachments.js";
import { isObj } from "../core/util.js";
import { LOGOS_ANSWER } from "../shared/logos.js";
import { drawingsOf, logosNamed } from "./logosNamed.js";
import type { SeenVersion } from "./materialise.js";

export type { ExportMeta } from "../shared/types.js";

/** The paths of the small answers, in the order `data/index.js` lists them. `/reference` is there only when the project has
 *  reference notes (the page then shows its Reference notes button), `/metrics` only with `--with metrics`. */
export const SNAPSHOT_PATHS = ["/me", "/hub", "/state", "/catalog", "/comments", "/checklist", "/decisions", "/notes", "/findings", "/metrics", "/characteristics", "/reference"] as const;

export const INDEX_FILE = "data/index.js";

/** A field of an answer: sent as the server gave it, or replaced by what an export shows. */
type Clean<T> = { [K in keyof T]-?: "keep" | ((value: T, meta: ExportMeta) => T[K]) };

/** Nothing can be changed in an export. A field added to `Permissions` fails the typecheck here until it is set. */
const NO_PERMISSIONS: Permissions = {
  editThis: false,
  createDraft: false,
  applyDraft: false,
  discardDraft: false,
  comment: false,
  attach: false,
  import: false,
  test: false,
  checklist: false,
  reference: false,
  propose: false,
  // A static export opens no file on the reader's computer: its page offers Copy path only (Wave 16b).
  openLocal: false,
  exportHere: false,
};

/**
 * `/state`. A field added to `AppState` fails the typecheck here until it is classified. Replaced: the folders (absolute
 * paths), the clock (`today`), the process's revision counter (`version`), git and drafts (server-side), who is signed
 * in and what they may do (nobody; nothing). Kept: the model as computed, and `loadErrors`, which come from the model
 * files alone (validate.ts, no paths) and are what a person reading the model should see.
 */
const STATE: Clean<AppState> = {
  workspace: "keep",
  root: () => "",
  codeRoot: () => "",
  codeOff: () => undefined,
  deprecated: () => undefined, // an export is never of a draft
  elements: "keep",
  relationships: "keep",
  noLinesExpected: "keep",
  diagrams: "keep",
  pinned: "keep",
  tagGroups: "keep",
  characteristics: "keep",
  costSettings: "keep",
  // Only the Rules page reads them, and an export has none.
  rulesSettings: () => ({ presets: [], overrides: {} }),
  lenses: "keep",
  defaultLens: "keep",
  flows: "keep",
  decisions: "keep",
  // No date: nothing is flagged as due (the owner's rule for `main` without --date).
  today: (_, m) => m.date ?? "0000-01-01",
  loadErrors: "keep",
  enums: "keep",
  technologies: "keep",
  styles: "keep",
  sections: "keep",
  canUndo: () => false,
  canRedo: () => false,
  lostApply: () => undefined,
  stepNeedsApply: () => undefined,
  readOnly: () => true,
  readOnlyServer: () => true,
  me: () => null,
  loginRequired: () => false,
  can: () => ({ ...NO_PERMISSIONS }),
  permissions: () => ["open"],
  model: () => ({ ref: "main", title: "Main model" }),
  version: () => "export",
  dp: () => undefined, // there is no server that could have another one by now
  drafts: () => [],
  compare: () => null,
  git: () => null,
  // `--as ROLE`: the marks on what connects to left-out parts, and the role's name, which the report gives too.
  partial: "keep",
  audience: () => undefined, // an export has no sign-in
};

/** `/hub`: a hub of one, nobody signed in, nothing to manage; the project's folder is not shown. */
const HUB: Clean<HubInfo> = {
  mode: () => "single",
  name: "keep",
  projects: (h) => h.projects.map((p) => ({ id: p.id, name: p.name, description: p.description, path: "", error: p.error, catalog: false, role: null })),
  catalog: () => null,
  canAdmin: () => false,
  canManagePeople: () => false,
  canSetBmo: () => false,
  credentials: () => null,
  loginRequired: () => false,
  me: () => null,
  readOnly: () => true,
  dp: () => undefined,
};

/** `/findings`: no stale acknowledgements (see the file header). */
const FINDINGS: Clean<FindingsResponse> = {
  findings: "keep",
  more: "keep",
  stale: () => [],
  notChecked: "keep",
};

/** `/metrics`: the figures of the model on disk; nothing is compared with it. `problem` says why there are none. */
const METRICS: Clean<MetricsResponse> = {
  levels: "keep",
  examples: "keep",
  before: () => null,
  problem: "keep",
};

/** `/characteristics`: the table of the model on disk; nothing is compared with it. `problem` says why there is none. */
const CHARACTERISTICS: Clean<CharacteristicsResponse> = {
  parts: "keep",
  decisions: "keep",
  before: () => null,
  problem: "keep",
};

/** `/reference`: the project's own notes; nothing can be changed and there is no hub (a hub's notes are never exported). */
const REFERENCE_LIST: Clean<ReferenceListResponse> = {
  entries: "keep",
  unreadable: "keep",
  hubUnreadable: () => undefined,
  starters: "keep",
  canEdit: () => false,
  canEditHub: () => false,
  inHub: () => false,
  off: () => undefined,
};

/** A decision's `local:` link with the file name only (`--without local-paths`): never a path, and marked so the page says so. */
export function nameOnly(l: DecisionLink): DecisionLink {
  if (l.kind !== "local") return l;
  const parts = l.target.split("/").filter((p) => p && p !== "~");
  const name = parts[parts.length - 1] ?? "(file)";
  // The title can be the path itself, and a title or a note can hold it.
  const cut = (text: string) => text.split(l.target).join(name);
  return { ...l, title: cut(l.title), target: name, note: cut(l.note), pathRemoved: true };
}

/** A `local:` path written as text (in a section dp does not parse): up to white space, a closing bracket or a quote. */
const LOCAL_TEXT = /local:[^\s)>\]"'`]+(?![^\s)>\]"'`])(?! \(file name only\))/g;

/** The `local:` paths written as text in a decision's unparsed sections (any `extra` section, a "Links" one included). */
export function localPathsInExtra(d: Decision): string[] {
  return d.extra.flatMap((x) => x.body.match(LOCAL_TEXT) ?? []);
}

/** A decision with the `local:` paths in its unparsed sections cut to the file name (`--without local-paths`). */
export function extraNameOnly(d: Decision): Decision {
  if (!d.extra.some((x) => x.body.includes("local:"))) return d;
  const cut = (m: string): string => {
    const parts = m
      .slice(6)
      .split("/")
      .filter((p) => p && p !== "~");
    return `local:${parts[parts.length - 1] ?? "(file)"} (file name only)`;
  };
  return { ...d, extra: d.extra.map((x) => ({ ...x, body: x.body.replace(LOCAL_TEXT, cut) })) };
}

/** A file on someone's computer, attached, with its file name only (`--without local-paths`): never a path, and marked so the page says so. */
export function localAttachmentNameOnly(a: LocalAttachment): LocalAttachment {
  const parts = a.local.split(/[/\\]/).filter((p) => p && p !== "~");
  return { ...a, local: parts[parts.length - 1] ?? "(file)", pathRemoved: true };
}

const isLocalAttachment = (x: unknown): x is LocalAttachment => typeof x === "object" && x !== null && typeof (x as { local?: unknown }).local === "string" && !("hash" in x);

/**
 * `value` with `f` applied to each file in every `attachments` list inside it (an element's, a relationship's, a
 * diagram's, a decision's, a thread's or a reply's). A new object only where something changed, with the keys in their
 * order: the same answer gives the same bytes.
 */
function mapAttachments<T>(value: T, f: (a: AttachmentRef) => AttachmentRef): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const out = v.map(walk);
      return out.some((x, i) => x !== v[i]) ? out : v;
    }
    if (typeof v !== "object" || v === null) return v;
    let out: Record<string, unknown> | null = null;
    for (const [k, x] of Object.entries(v)) {
      const files = k === "attachments" && Array.isArray(x) ? x.map((a: AttachmentRef) => f(a)) : null;
      const y = files ? (files.some((a, i) => a !== (x as AttachmentRef[])[i]) ? files : x) : walk(x);
      if (y !== x) (out ??= { ...(v as Record<string, unknown>) })[k] = y;
    }
    return out ?? v;
  };
  return walk(value) as T;
}

/** The same for the files on someone's computer only. */
export const mapLocalAttachments = <T>(value: T, f: (a: LocalAttachment) => LocalAttachment): T => mapAttachments(value, (a) => (isLocalAttachment(a) ? f(a) : a));

/** No name of a person who attached a file: the page never shows it, so nobody would look for it in an export. */
export const withoutAttachers = <T>(value: T): T => mapAttachments(value, (a) => (a?.by ? { ...a, by: "" } : a));

/** The decisions with each `local:` link's target blanked: what the local-path guard reads in place of the stored targets. */
export function exemptLocalTargets(decisions: readonly Decision[]): Decision[] {
  return decisions.map((d) => (d.links?.some((l) => l.kind === "local") ? { ...d, links: d.links.map((l) => (l.kind === "local" ? { ...l, target: "" } : l)) } : d));
}

const ME: Clean<MeResponse> = {
  loginRequired: () => false,
  user: () => null,
};

/** Apply a table; a field the server sent that the table does not name is an error (the type and the answer differ). */
function clean<T extends object>(table: Clean<T>, value: T, meta: ExportMeta, what: string): T {
  const extra = Object.keys(value).filter((k) => !(k in table));
  if (extra.length)
    throw new Error(`The export does not know the field${extra.length === 1 ? "" : "s"} ${extra.join(", ")} of ${what}: classify ${extra.length === 1 ? "it" : "them"} in src/export/snapshot.ts.`);
  const out = {} as Record<string, unknown>;
  for (const [k, rule] of Object.entries(table) as [keyof T & string, Clean<T>[keyof T]][]) {
    out[k] = rule === "keep" ? value[k] : (rule as (v: T, m: ExportMeta) => unknown)(value, meta);
  }
  return out as T;
}

/** JSON that can sit inside a <script> element and in a .js file: "<" and the two JavaScript line separators escaped. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** The data file of one lazily loaded answer. */
export const lazyFile = (apiPath: string): string => `data/d-${crypto.createHash("sha256").update(apiPath).digest("hex").slice(0, 16)}.js`;

/** The text of that file: the answer is what stands between LAZY_IS and LAZY_END. */
const LAZY_START = "window.__DP_EXPORT__.answers[";
const LAZY_IS = "] = ";
const LAZY_END = ";\n";
const lazyText = (apiPath: string, value: unknown): string => `${LAZY_START}${scriptJson(apiPath)}${LAZY_IS}${scriptJson(value)}${LAZY_END}`;

/** The path of a data file and the JSON text of its answer, as the file holds them; null when it is no such file. */
export function readLazy(file: Buffer): { apiPath: string; json: Buffer } | null {
  // A path is URL-encoded, so it holds no space and the first LAZY_IS ends it.
  const is = file.indexOf(LAZY_IS);
  const end = file.length - LAZY_END.length;
  const from = is + LAZY_IS.length;
  if (is < 0 || from > end || file.toString("latin1", 0, LAZY_START.length) !== LAZY_START || file.toString("latin1", end) !== LAZY_END) return null;
  const apiPath: unknown = JSON.parse(file.toString("utf8", LAZY_START.length, is));
  return typeof apiPath === "string" ? { apiPath, json: file.subarray(from, end) } : null;
}

const STORED_PATH = "/attachments/";
/** Whether a path of `lazy` is a stored file (`ExportedFile`) and no answer. */
export const isStoredFilePath = (apiPath: string): boolean => apiPath.startsWith(STORED_PATH);

/** What every text that names a stored file holds. */
const NAMES_FILE = /attachment:[0-9a-f]{64}/;

/**
 * Add the stored files that an answer names: those in its `attachments` lists, and those its Markdown texts show or link to. `read`: the texts
 * read so far. The same note stands in several answers, and reading a long one as Markdown takes time.
 */
export function storedFilesNamed(value: unknown, into: Set<string>, read = new Set<string>()): void {
  if (typeof value === "string") {
    if (read.has(value) || !NAMES_FILE.test(value)) return;
    read.add(value);
    for (const hash of attachmentRefsIn(value)) into.add(hash);
  } else if (Array.isArray(value)) for (const x of value) storedFilesNamed(x, into, read);
  else if (isObj(value))
    for (const [k, x] of Object.entries(value)) {
      if (k === "attachments" && Array.isArray(x)) for (const a of x) if (isObj(a) && isAttachmentHash(a.hash)) into.add(a.hash);
      storedFilesNamed(x, into, read);
    }
}

/** A stored file that is in the export. */
export interface StoredFile {
  hash: string;
  type: AttachmentType;
  /** Bytes. */
  size: number;
  /** What a text file says; null for every other type: dp cannot look inside those. */
  text: string | null;
}

/** What became of the stored files that the answers name (`--with attachments`), each list by hash. */
export interface AttachedFiles {
  /** Their data files (relative path → bytes). */
  data: Map<string, Buffer>;
  held: StoredFile[];
  /** The version holds no such file. */
  missing: string[];
  /** The file is there and is not what its name says: it was changed outside dp, or git keeps or gave it in another form. */
  changed: string[];
}

export interface Snapshot {
  /** The files with the answers (relative path → text). `lazy` in data/index.js names the data files of `attached` too. */
  files: Map<string, string>;
  /** Null without `attachments`. */
  attached: AttachedFiles | null;
}

const TYPE_OF_MIME: ReadonlyMap<string, AttachmentType> = new Map(ATTACHMENT_TYPES.map((t) => [ATTACHMENT_TYPE_INFO[t].mime, t]));

/** The stored files of `hashes`, as `app` gives them. */
async function attachedFiles(app: Hono, hashes: ReadonlySet<string>): Promise<AttachedFiles> {
  const out: AttachedFiles = { data: new Map(), held: [], missing: [], changed: [] };
  for (const hash of [...hashes].sort()) {
    const apiPath = `${STORED_PATH}${hash}`;
    const res = await app.request(`http://127.0.0.1/api${apiPath}`, { headers: { Host: "127.0.0.1" } });
    if (res.status === 404) out.missing.push(hash);
    else if (res.status === 422) out.changed.push(hash);
    else {
      const mime = res.headers.get("Content-Type") ?? "";
      const type = TYPE_OF_MIME.get(mime);
      if (res.status !== 200 || !type) throw new Error(`The export could not read ${apiPath}: ${res.status} ${mime}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      out.data.set(lazyFile(apiPath), Buffer.from(lazyText(apiPath, { mime, base64: bytes.toString("base64") } satisfies ExportedFile), "utf8"));
      out.held.push({ hash, type, size: bytes.length, text: type === "text" ? new TextDecoder().decode(bytes) : null });
    }
  }
  return out;
}

/** The diagrams a diagram links to: drill-downs, breadcrumbs, line details and drill targets, its connector's code. */
function linkedKeys(d: Diagram): string[] {
  const out: string[] = [];
  for (const c of d.breadcrumb ?? []) out.push(c.key);
  for (const n of d.nodes ?? []) if (n.drillKey) out.push(n.drillKey);
  for (const e of d.edges ?? []) {
    if (e.detailKey) out.push(e.detailKey);
    for (const t of e.drillTargets ?? []) out.push(t.key);
  }
  if (d.connector?.codeKey) out.push(d.connector.codeKey);
  return out;
}

/** A key source that has no key and never makes one: the snapshot reads no credentials. */
const NO_KEYS: KeySource = {
  kind: "environment",
  path: null,
  current: () => null,
  forSealing: () => {
    throw new Error("The static export uses no credentials.");
  },
  install: () => false,
};

export interface SnapshotOptions {
  /** What the role of the export sees (materialise.ts); null: everything. Never left out, so that nobody exports the whole model by forgetting it. */
  seen: SeenVersion | null;
  /** More folders whose paths must not appear in any file (the project folder, the code folder). The temporary folder
   *  and the home folder are always checked. */
  forbid?: readonly LocalFolder[];
  /** The path text of the decisions' `local:` links: kept as stored (the default) or the file name only (`--without local-paths`). */
  localPaths?: "keep" | "name";
  /** False (`--without findings`): no `/findings` answer, so the page offers no findings. */
  findings?: boolean;
  /** True (`--with metrics`): the `/metrics` answer, so the page offers the figures of the model. */
  metrics?: boolean;
  /** True (`--with attachments`): the stored files that the answers name, taken from the temporary folder. */
  attachments?: boolean;
  /** Why no box is expected to have a line (a hub's shared catalog), as in the app (`AppOptions.noLinesExpected`). */
  noLinesExpected?: string;
}

/** The options of the apps the answers come from. */
const APP: ServerOptions = { readOnly: true, noCode: true, keys: NO_KEYS, testingOff: "A static export has no testing mode." };

/** What is asked of the whole version, with what the role cannot see beside it. */
const FROM_WHOLE: ReadonlySet<string> = new Set(["/findings", "/checklist", "/comments"]);

/** The routes of `FROM_WHOLE`. */
function checksOf({ sight, view, whole }: SeenVersion, options: ServerOptions): Hono {
  const { ctx } = buildApp(whole, options);
  const seen: Ctx = {
    ...ctx,
    sel: () => ({ ...ctx.sel(), src: view, real: view.real, hidden: view.hidden, sight }),
    viewOf: (version, ...withThese) => sight.see(version, ...withThese),
    sightFor: () => sight,
  };
  const app = new Hono();
  onError(app);
  app.use("/api/*", authorize(seen)); // only what leaves the hidden parts out answers a role with a list
  registerFindings(app, seen);
  registerChecklist(app, seen);
  registerComments(app, seen);
  return app;
}

/**
 * The files of the export's data, from the temporary project in `dir` (materialise.ts). Throws when a read fails, when an
 * answer has a field the cleaning tables do not know, or when a file with answers would carry a local path.
 */
export async function buildSnapshot(dir: string, meta: ExportMeta, opts: SnapshotOptions): Promise<Snapshot> {
  const { seen } = opts;
  const options = { ...APP, noLinesExpected: opts.noLinesExpected };
  const { app, ctx } = buildApp(dir, { ...options, viewAs: seen && { rule: seen.sight.rule, marks: seen.view.marks } });
  const checks = seen && checksOf(seen, options);
  const get = async (apiPath: string): Promise<{ status: number; body: unknown }> => {
    const from = checks && FROM_WHOLE.has(apiPath) ? checks : app;
    const res = await from.request(`http://127.0.0.1/api${apiPath}`, { headers: { Host: "127.0.0.1" } });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON: kept as text for the message */
    }
    return { status: res.status, body };
  };
  const need = async <T>(apiPath: string): Promise<T> => {
    const { status, body } = await get(apiPath);
    if (status !== 200) {
      const detail = body && typeof body === "object" && "detail" in body ? String((body as { detail: unknown }).detail) : "";
      throw new Error(`The export could not read ${apiPath}: ${status}${detail ? ` ${detail}` : ""}`);
    }
    return body as T;
  };

  const answers: Record<string, unknown> = {};
  answers["/me"] = clean(ME, await need<MeResponse>("/me"), meta, "/api/me");
  answers["/hub"] = clean(HUB, await need<HubInfo>("/hub"), meta, "/api/hub");
  const state = clean(STATE, await need<AppState>("/state"), meta, "/api/state");
  answers["/state"] = state;
  answers["/catalog"] = await need<CatalogEntry[]>("/catalog");
  answers["/comments"] = await need<CommentList>("/comments");
  answers["/checklist"] = await need<ChecklistResponse>("/checklist");
  const decisions = await need<Decision[]>("/decisions");
  answers["/decisions"] = opts.localPaths === "name" ? decisions.map((d) => extraNameOnly(d.links?.length ? { ...d, links: d.links.map(nameOnly) } : d)) : decisions;
  answers["/notes"] = await need<NotesResponse>("/notes");
  if (opts.findings !== false) answers["/findings"] = clean(FINDINGS, await need<FindingsResponse>("/findings"), meta, "/api/findings");
  if (opts.metrics) answers["/metrics"] = clean(METRICS, await need<MetricsResponse>("/metrics"), meta, "/api/metrics");
  answers["/characteristics"] = clean(CHARACTERISTICS, await need<CharacteristicsResponse>("/characteristics"), meta, "/api/characteristics");
  const reference = clean(REFERENCE_LIST, await need<ReferenceListResponse>("/reference"), meta, "/api/reference");
  if (reference.entries.length || reference.unreadable?.length) answers["/reference"] = reference;

  // The answers in data files of their own, loaded when first asked for: each reference note, then each diagram.
  const lazyAnswers = new Map<string, unknown>();
  for (const e of reference.entries) {
    const apiPath = `/reference/${encodeURIComponent(e.slug)}`;
    lazyAnswers.set(apiPath, await need<ReferenceEntry>(apiPath));
  }

  // Every listed diagram and flow (an error when one cannot be drawn), then what they link to (left out when the app
  // has no such diagram, as the live app would answer 404 there too).
  const listed = new Set([...state.diagrams.map((d) => d.key), ...state.flows.map((f) => f.key)]);
  const queue = [...listed];
  const asked = new Set(queue);
  while (queue.length) {
    const key = queue.shift()!;
    const apiPath = `/diagrams/${encodeURIComponent(key)}`;
    let d: Diagram;
    if (listed.has(key)) d = await need<Diagram>(apiPath);
    else {
      const { status, body } = await get(apiPath);
      if (status === 404) continue;
      if (status !== 200) throw new Error(`The export could not read ${apiPath}: ${status}`);
      d = body as Diagram;
    }
    lazyAnswers.set(apiPath, d);
    for (const k of linkedKeys(d)) {
      if (asked.has(k)) continue;
      asked.add(k);
      queue.push(k);
    }
  }

  // Nobody's name beside an attached file. One on someone's computer: the file name only with --without local-paths (the path text otherwise).
  const asExported = <T>(v: T): T => (opts.localPaths === "name" ? mapLocalAttachments(withoutAttachers(v), localAttachmentNameOnly) : withoutAttachers(v));
  for (const [k, v] of Object.entries(answers)) answers[k] = asExported(v);
  for (const [k, v] of lazyAnswers) lazyAnswers.set(k, asExported(v));

  let attached: AttachedFiles | null = null;
  if (opts.attachments) {
    const [named, read] = [new Set<string>(), new Set<string>()];
    for (const v of [...Object.values(answers), ...lazyAnswers.values()]) storedFilesNamed(v, named, read);
    // A text that no page reads as Markdown, such as a description, can hold the same words and shows no file. The app's own rule says what refers to one.
    const checklist = answers["/checklist"] as ChecklistResponse;
    const refers = filesSeen([ctx.project], ctx, () => checklist.items.flatMap((i) => [i.text, i.answer ?? ""]));
    attached = await attachedFiles(app, new Set([...named].filter(refers)));
  }

  const logos = new Set<string>();
  // Not those that dp only suggests to somebody who types: nobody types here.
  for (const v of [...Object.values({ ...answers, "/state": { ...state, technologies: [] } }), ...lazyAnswers.values()]) logosNamed(v, logos);
  const drawings = drawingsOf(logos);
  if (Object.keys(drawings).length) lazyAnswers.set(LOGOS_ANSWER, drawings);

  const files = new Map<string, string>();
  for (const [apiPath, v] of lazyAnswers) files.set(lazyFile(apiPath), lazyText(apiPath, v));
  const lazy = Object.fromEntries([...lazyAnswers.keys(), ...(attached?.held ?? []).map((f) => STORED_PATH + f.hash)].sort().map((p) => [p, lazyFile(p)]));
  // A SHA-256 prefix clash: not expected.
  if (new Set(Object.values(lazy)).size < Object.keys(lazy).length) throw new Error("Two answers share a data file.");
  const data: ExportData = { format: 1, meta, answers, lazy };
  files.set(INDEX_FILE, `window.__DP_EXPORT__ = ${scriptJson(data)};\n`);

  // The guard reads every file with answers as it is written, except for two fields that hold path text a person stored, shown
  // there and only there: the targets of the `local:` links in data/index.js's `/decisions` answer (Wave 21), and the
  // `local` path of each attached file on someone's computer, in every file (Wave 16a). The same text anywhere else
  // (a decision's context, a link's title or note, a comment, a file's name) is still checked.
  const blank = <T>(v: T): T => mapLocalAttachments(v, (a) => ({ ...a, local: "" }));
  const checked = new Map(files);
  for (const [apiPath, v] of lazyAnswers) checked.set(lazyFile(apiPath), lazyText(apiPath, blank(v)));
  const guardAnswers: Record<string, unknown> = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, blank(v)]));
  guardAnswers["/decisions"] = exemptLocalTargets(guardAnswers["/decisions"] as Decision[]);
  const guardData: ExportData = { ...data, answers: guardAnswers };
  checked.set(INDEX_FILE, `window.__DP_EXPORT__ = ${scriptJson(guardData)};\n`);
  const temporary = [dir, ...(seen ? [seen.whole] : [])].map((p) => ({ label: "the temporary folder", path: p }));
  guardPaths(checked, [...temporary, { label: "the home folder", path: os.homedir() }, ...(opts.forbid ?? [])]);
  return { files: new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), attached };
}

/** A path as typed and with links resolved. */
function forms(p: string): string[] {
  const abs = path.resolve(p);
  let real = abs;
  try {
    real = fs.realpathSync.native(abs);
  } catch {
    /* gone: the path as given */
  }
  return [...new Set([abs, real])];
}

/** Whether `text` holds `p` as a path: the next character is a separator, a quote, white space, or the text ends (so `/app` is not found in `/apps/1`). */
function holdsPath(text: string, p: string): boolean {
  for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) {
    const next = text[i + p.length];
    if (next === undefined || /[/\\"'`\s]/.test(next)) return true;
  }
  return false;
}

/** A folder whose path must not leave this computer, and what it is called in a sentence ("the home folder"). */
export interface LocalFolder {
  label: string;
  path: string;
}

/** Finds the first of `folders` whose path a text holds, as text or as it appears inside a JSON string: its label, or null. The root folder is never looked for. */
export function folderFinder(folders: readonly LocalFolder[]): (text: string) => string | null {
  const needles = folders
    .filter((f) => f.path)
    .flatMap((f) => forms(f.path).flatMap((p) => (p === path.parse(p).root ? [] : [p, scriptJson(p).slice(1, -1)].map((text) => ({ label: f.label, text })))));
  return (text) => needles.find((n) => holdsPath(text, n.text))?.label ?? null;
}

/** Refuse when a file holds one of the folders (`folderFinder`). */
export function guardPaths(files: ReadonlyMap<string, string>, folders: readonly LocalFolder[]): void {
  const find = folderFinder(folders);
  for (const [file, text] of files) {
    const label = find(text);
    if (label) throw new Error(`The export would carry a local path (${label}) in ${file}; nothing was written.`);
  }
}

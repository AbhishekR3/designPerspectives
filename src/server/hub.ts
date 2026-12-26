/**
 * A hub of projects (HUB-04): `dp serve --hub DIR` serves several project folders from one server.
 *
 *   DIR/hub.json            {"version": 1, "name": "...", "catalog": "catalog", "projects": [{"id", "path", "name"?, "onlyPeopleIAdd"?, "madeByDp"?}]}
 *   DIR/catalog/            the shared catalog: a normal project folder (H4)
 *   DIR/.dp/users.json      one sign-in for every project (optional)
 *   DIR/.dp/credentials.json  integration credentials (H5)
 *
 * Each project is served by its own app (`buildApp`, unchanged route modules), built on first use.
 * This app answers sign-in, the hub-level routes and the UI itself, and passes every other API
 * request to the project named by the `X-DP-Project` header. The sign-in is shared, so one session
 * covers every project. A project folder may not contain the hub folder or another project, so no
 * project's code routes can reach `hub.json`, the catalog or another project's model; and no project
 * folder may be hidden (such as `.dp` or `.git`), as written or through a link (`folderProblem`). Folders
 * are compared by their real names, so letter case cannot make one folder look like two (on a disk that
 * ignores case, `PAYMENTS` is the folder `payments`).
 *
 * `"onlyPeopleIAdd": true` on a project (written only for a project made with "Only people I add", SEC-05): a person the
 * users file gives no role of its own there has no access to it, instead of their role everywhere (`roleIn`,
 * src/shared/roleWords.ts), so people added later get no access either. `"madeByDp": true` on a project (written only for
 * a folder dp created: the new-project dialog on a folder that did not exist, the demo of a new hub, the demo hub's projects
 * copied into a new hub; never for an adopted folder or a hand-written entry): removing the project with its files may delete
 * the whole folder (core/projectRemoval.ts); without it only `architecture/` and `.dp/` may go. Fields dp does not know, at
 * the top and on each project, are kept as they are when dp writes the file.
 */

import fs from "node:fs";
import path from "node:path";
import { Hono, type Context } from "hono";
import { caseInsensitiveDisk, isHidden, isObj, realLoose, stableJson } from "../core/util.js";
import { inPrivateFolder } from "../core/codeFiles.js";
import { ACKS_KEY } from "../core/ackData.js";
import { ModelError, withoutProperties, withoutRaters } from "../core/modelEdits.js";
import { hubReferencePath, ReferenceStore } from "../core/reference.js";
import { clearProjectRoles, isProjectId, onlyPeopleIAdd, UsersError, type OnlyPeopleIAdd } from "../core/users.js";
import { projectScopes, rolesFor } from "../core/roles.js";
import { syncCopies } from "../core/catalog.js";
import { CredentialStore } from "../core/credentials.js";
import { checkProject, type CheckOptions, type CheckResult } from "../core/cliReports.js";
import { acceptOnApply, forgetOnApply } from "../core/commitSetting.js";
import { broughtSettings, hubFolders, shownModelName, type Brought } from "../core/hubFolders.js";
import { deletePaths, insideFolder, removalPlan, type RemovalPlan } from "../core/projectRemoval.js";
import { logError, logLine } from "../core/logContext.js";
import type { Sidecar } from "../core/designPerspectivesFile.js";
import type { Workspace } from "../core/workspace.js";
import type {
  BroughtSettingsAnswer,
  CatalogUpdate,
  CommentCounts,
  Decision,
  ExistingModelAnswer,
  HubFoldersAnswer,
  NewProjectAnswer,
  ProjectRemovalAnswer,
  ProjectRemovalPreview,
} from "../shared/types.js";
import { ARCH_DIR, atomicWrite, DEMO_DIR, initProject, NotFound, Project, SIDECAR_FILE, WORKSPACE_FILE } from "../core/project.js";
import { DECISIONS_DIR } from "../core/decisions.js";
import { ATTACHMENTS_DIR, attachmentsPath, AttachmentStore } from "../core/attachments.js";
import { refsInVersion } from "../core/attachmentRefs.js";
import { readDemoHistory, writeDemoHistory } from "../demo/demoHistory.js";
import { Auth } from "./auth.js";
import { buildApp, onError, type ServerOptions } from "./app.js";
import type { Ctx } from "./routeContext.js";
import { installProtection, isUpload } from "./requestProtection.js";
import { logPerson, markForwarded, requestLog } from "./requestLog.js";
import { registerHubBmo } from "./routes/bmo.js";
import { migrateAllowedRoles } from "../assistant/settings.js";
import { projectCodeGate } from "../assistant/fileGate.js";
import { readNotSecret } from "../assistant/notSecret.js";
import { fill } from "../import/interviewFamilies.js";
import { TEXTS } from "../import/interviewTexts.js";
import { needAdmin, registerCredentials, registerHub, whoOf, type HubCtx, type HubEntry } from "./routes/hub.js";
import { registerHelpSearch } from "./routes/help.js";
import { registerPeople } from "./routes/people.js";
import { registerHubReference } from "./routes/reference.js";
import { registerUi } from "./routes/ui.js";
import { body as readBody, HttpError, objBody, sealAtStart } from "./routeContext.js";

export const HUB_FILE = "hub.json";
export const CATALOG_ID = "catalog";

export class HubError extends Error {}

/** What a copy of a project starts from (`Hub.sourceModel`): its main model, and the store its attached files are in. */
export interface CopySource {
  workspace: Workspace;
  sidecar: Sidecar;
  decisions: Decision[];
  attachments: AttachmentStore;
}

/** `POST /api/hub/projects` with `onlyPeopleIAdd` while sign-in is off. */
export const ONLY_PEOPLE_I_ADD_OFF =
  '"Only people I add" needs sign-in: with sign-in off there are no people to keep out, and everyone who reaches the server can open every project. Turn sign-in on with `dp users init` on the server first.';

/** New project on a folder that already holds a model: refused until the caller says to use that model (`adopt`). */
export class ExistingModel extends Error {
  constructor(
    readonly folder: string,
    /** The name of the workspace found there ("" when it cannot be read). */
    readonly workspaceName: string,
  ) {
    super(`The folder "${folder}" already holds a model${workspaceName ? ` ("${workspaceName}")` : ""}.`);
  }
}

/** New project on a folder whose `.dp/` holds settings dp would act on: refused until the caller confirms exactly these (`brought`). */
export class BroughtSettings extends Error {
  constructor(
    readonly folder: string,
    readonly what: Brought,
  ) {
    const parts = [...(what.roles.length ? ["accepted roles"] : []), ...(what.notSecret.length ? ['a "not a secret" list'] : []), ...(what.also ? ["commits when a draft is applied"] : [])];
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
    super(`The folder "${folder}" brings its own settings for dp in .dp/: ${list}. They would count as if someone had accepted them here, so look at them first.`);
  }
}

/** One project of hub.json. */
export interface HubProject {
  id: string;
  path: string;
  name?: string;
  /** Made with "Only people I add": people without a role of their own there have no access (written only when true). */
  onlyPeopleIAdd?: true;
  /** dp created the project folder, so removing the project with its files may delete all of it (written only when true). */
  madeByDp?: true;
  /** Fields dp does not know, kept as they are. */
  extra?: Record<string, unknown>;
}

export interface HubFile {
  version: 1;
  name: string;
  /** Folder of the shared catalog, relative to the hub (null: no catalog). */
  catalog: string | null;
  projects: HubProject[];
  /** Fields dp does not know, kept as they are. */
  extra?: Record<string, unknown>;
}

const HUB_KEYS = ["version", "name", "catalog", "projects"];
const PROJECT_KEYS = ["id", "path", "name", "onlyPeopleIAdd", "madeByDp"];

/** The fields of `o` that are not in `known` (undefined when there are none). */
function extraOf(o: Record<string, unknown>, known: readonly string[]): Record<string, unknown> | undefined {
  const rest = Object.entries(o).filter(([k]) => !known.includes(k));
  return rest.length ? Object.fromEntries(rest) : undefined;
}

/** Comparison of resolved folders: `fold` (a disk that ignores letter case) compares ignoring case. */
const fold = (p: string, ci: boolean) => (ci ? p.toLowerCase() : p);
const inside = insideFolder;

/** The part of `real` below the deepest folder it shares with `base` (both absolute). */
function belowCommon(base: string, real: string, ci: boolean): string {
  const a = base.split(path.sep);
  const b = real.split(path.sep);
  let i = 0;
  while (i < a.length && i < b.length && fold(a[i]!, ci) === fold(b[i]!, ci)) i++;
  return b.slice(i).join(path.sep);
}

/**
 * Why `p` cannot be a project's (or the catalog's) folder in the hub `dir`, or null when it can.
 *
 * Never a hidden folder (a segment starting with ".", such as `.dp` with the users and credentials, or
 * `.git`) as written, and never the hub folder itself: a project's code routes read and write its folder.
 * After following links (up to the deepest part that exists, so a folder not made yet can be checked) the
 * real folder is refused when it is, or is inside, a `.dp` or `.git` folder, or when any part of its real
 * path below the folder it shares with the hub starts with "." (a link to `~/.ssh` is refused, a hub that
 * itself lives in a hidden folder is fine). `strict` (a folder sent to `POST /api/hub/projects`): a relative
 * path with no `..`, inside the hub after following links. Otherwise (an entry in `hub.json`, which only
 * someone with the hub folder can write) a folder outside the hub (`../x`, or an absolute path) is allowed
 * too (HUB-04).
 */
export function folderProblem(dir: string, p: string, strict: boolean): string | null {
  const written = p.trim();
  if (!written) return "is empty";
  if (strict && (path.isAbsolute(written) || path.win32.isAbsolute(written))) return "must be a folder inside the hub, written relative to it";
  const parts = written.split(/[\\/]+/);
  if (strict && parts.includes("..")) return 'must be a folder inside the hub (no "..")';
  if (isHidden(written)) return "is a hidden folder (a name starting with a dot); hidden folders hold private files and are never served";
  const ci = caseInsensitiveDisk(dir);
  const hub = realLoose(dir);
  const real = realLoose(path.resolve(dir, written));
  if (fold(real, ci) === fold(hub, ci)) return "is the hub folder itself";
  // Kept for the hub-wide reference notes (reference.ts), whatever case or link leads there. Only when adding: a hub.json
  // that already lists such a folder keeps opening, with the hub's reference notes off (`referenceOffReason`).
  if (strict && inside(realLoose(hubReferencePath(dir)), real, ci)) return 'is in the folder "reference", which holds the hub\'s reference notes';
  if (!inside(hub, real, ci) && strict) return "leads outside the hub folder (through a link)";
  if (isHidden(belowCommon(hub, real, ci))) return "leads into a hidden folder (through a link)";
  if (inPrivateFolder(real)) return "leads into a .dp or .git folder";
  return null;
}

/** The folders of a project that are dp's own: the model, and the accounts, roles and settings. */
const DP_FOLDERS = [ARCH_DIR, ".dp"];

/** What is at `p` with links followed: a folder, something else (also when a part of the path above it is a file), or nothing. */
function kindAt(p: string): "dir" | "other" | null {
  try {
    return fs.statSync(p).isDirectory() ? "dir" : "other";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? null : "other";
  }
}

/**
 * Why `p` cannot be added from the browser, or null: the rules of `folderProblem`, and no link in dp's own folders in it, at any
 * depth, may lead out of it. A repository cloned into the hub can hold such a link (`architecture/workspace.json` is enough), and
 * dp would then show and write another project's model or roles, or a file outside the hub. (Someone with the hub folder can still
 * list such a project by hand.)
 */
function addProblem(dir: string, p: string): string | null {
  const why = folderProblem(dir, p, true);
  if (why) return why;
  const root = path.resolve(dir, p.trim());
  const there = kindAt(root);
  if (there !== "dir") return there && "is not a folder";
  const real = realLoose(root);
  const ci = caseInsensitiveDisk(dir);
  const seen = new Set<string>();
  /** What is wrong with the first link below `at` (itself included) that leads out, or with the first folder that cannot be looked through. */
  const leadsOut = (at: string): string | null => {
    const to = realLoose(path.join(root, at));
    if (!inside(real, to, ci)) return `holds "${at}" as a link that leads out of the folder`;
    if (seen.has(to) || kindAt(to) !== "dir") return null;
    seen.add(to);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(to, { withFileTypes: true });
    } catch {
      return `holds "${at}", which dp cannot read`;
    }
    for (const e of entries) {
      const out = e.isDirectory() || e.isSymbolicLink() ? leadsOut(`${at}/${e.name}`) : null;
      if (out) return out;
    }
    return null;
  };
  for (const f of DP_FOLDERS) {
    const out = leadsOut(f);
    if (out) return out;
    if (kindAt(path.join(root, f)) === "other") return `holds "${f}" as a file, where dp needs a folder`;
  }
  return kindAt(path.join(root, ARCH_DIR, WORKSPACE_FILE)) === "dir" ? `holds "${ARCH_DIR}/${WORKSPACE_FILE}" as a folder, where dp needs a file` : null;
}

/** Why the hub-wide reference notes are off for this hub (a project or the catalog is in the folder "reference"), or null. */
export function referenceOffReason(dir: string, file: HubFile): string | null {
  const ci = caseInsensitiveDisk(dir);
  const ref = realLoose(hubReferencePath(dir));
  const folders = [...file.projects.map((p) => p.path), ...(file.catalog ? [file.catalog] : [])];
  if (folders.some((f) => inside(ref, realLoose(path.resolve(dir, f)), ci))) return 'The hub\'s reference notes are off: the folder "reference" holds a project. Move that project to use them.';
  return null;
}

/** Read and check `hub.json`. Paths are resolved against the hub folder. */
export function readHubFile(dir: string): HubFile {
  const file = path.join(dir, HUB_FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (e) {
    throw new HubError(fs.existsSync(file) ? `${file} is not valid JSON: ${(e as Error).message}` : `There is no ${HUB_FILE} in ${dir}. Create one with \`dp init --hub ${dir}\`.`);
  }
  return checkHub(dir, raw, file);
}

/** The projects a folder serves, with their folders: every project of a hub and its catalog (when `dir` holds a
 *  `hub.json`), or the folder itself as a single project (ID null); `onlyPeopleIAdd` for a project made with "Only people
 *  I add". For the guard of `dp users` and BMO's settings. */
export function servedProjects(dir: string): { id: string | null; root: string; onlyPeopleIAdd?: boolean }[] {
  const root = path.resolve(dir);
  if (!fs.existsSync(path.join(root, HUB_FILE))) return [{ id: null, root }];
  const f = readHubFile(root);
  return [
    ...f.projects.map((p) => ({ id: p.id, root: path.resolve(root, p.path), ...(p.onlyPeopleIAdd ? { onlyPeopleIAdd: true } : {}) })),
    ...(f.catalog ? [{ id: CATALOG_ID, root: path.resolve(root, f.catalog) }] : []),
  ];
}

/** Check a hub file's content (`raw`, as parsed) against the folder `dir`; `file` names it in messages. */
export function checkHub(dir: string, raw: unknown, file = path.join(dir, HUB_FILE)): HubFile {
  if (!isObj(raw)) throw new HubError(`${file} must hold a JSON object.`);
  const projects = Array.isArray(raw.projects) ? raw.projects : null;
  if (!projects) throw new HubError(`${file} needs a "projects" list.`);
  const out: HubFile = { version: 1, name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : path.basename(path.resolve(dir)), catalog: null, projects: [] };
  if (raw.catalog !== undefined && raw.catalog !== null) {
    if (typeof raw.catalog !== "string" || !raw.catalog.trim()) throw new HubError(`"catalog" in ${file} must be a folder name or null.`);
    out.catalog = raw.catalog.trim();
    const why = folderProblem(dir, out.catalog, false);
    if (why) throw new HubError(`The catalog folder "${out.catalog}" in ${file} ${why}.`);
  }
  const ids = new Set<string>();
  for (const [i, p] of projects.entries()) {
    if (!isObj(p) || typeof p.id !== "string" || typeof p.path !== "string") throw new HubError(`Project ${i + 1} in ${file} needs "id" and "path".`);
    if (!isProjectId(p.id)) throw new HubError(`Project ID "${p.id}" in ${file}: use lower-case letters, digits and dashes.`);
    if (p.id === CATALOG_ID) throw new HubError(`The project ID "${CATALOG_ID}" is kept for the shared catalog.`);
    if (ids.has(p.id)) throw new HubError(`Two projects in ${file} have the ID "${p.id}".`);
    const why = folderProblem(dir, p.path, false);
    if (why) throw new HubError(`Project "${p.id}" in ${file}: the folder "${p.path}" ${why}.`);
    // Who may open the project depends on it: a value that is not true or false is refused, never read as false.
    if (p.onlyPeopleIAdd !== undefined && typeof p.onlyPeopleIAdd !== "boolean") throw new HubError(`Project "${p.id}" in ${file}: "onlyPeopleIAdd" must be true or false.`);
    // What a removal may delete depends on it: a value that is not true or false is refused, never read as either.
    if (p.madeByDp !== undefined && typeof p.madeByDp !== "boolean") throw new HubError(`Project "${p.id}" in ${file}: "madeByDp" must be true or false.`);
    ids.add(p.id);
    const extra = extraOf(p, PROJECT_KEYS);
    out.projects.push({
      id: p.id,
      path: p.path,
      ...(typeof p.name === "string" && p.name.trim() ? { name: p.name.trim() } : {}),
      ...(p.onlyPeopleIAdd === true ? { onlyPeopleIAdd: true as const } : {}),
      ...(p.madeByDp === true ? { madeByDp: true as const } : {}),
      ...(extra ? { extra } : {}),
    });
  }
  const extra = extraOf(raw, HUB_KEYS);
  if (extra) out.extra = extra;
  // Folders: none may hold the hub folder or another project (code routes of one could then write the
  // other). Compared after following links, so a link cannot hide that one folder holds another.
  const ci = caseInsensitiveDisk(dir);
  const roots = [...out.projects.map((p) => ({ id: p.id, root: realLoose(path.resolve(dir, p.path)) })), ...(out.catalog ? [{ id: CATALOG_ID, root: realLoose(path.resolve(dir, out.catalog)) }] : [])];
  const hub = realLoose(dir);
  for (const a of roots) {
    if (inside(a.root, hub, ci)) throw new HubError(`Project "${a.id}" (${a.root}) holds the hub folder; give it a folder of its own.`);
    for (const b of roots) if (a !== b && inside(a.root, b.root, ci)) throw new HubError(`Project "${a.id}" holds the folder of project "${b.id}"; projects need separate folders.`);
  }
  return out;
}

/** Write hub.json: the known fields in a fixed order, `onlyPeopleIAdd` and `madeByDp` only where they are true, then the unknown ones. */
export function writeHubFile(dir: string, hub: HubFile): void {
  const projects = hub.projects.map((p) => ({
    id: p.id,
    path: p.path,
    ...(p.name ? { name: p.name } : {}),
    ...(p.onlyPeopleIAdd ? { onlyPeopleIAdd: true } : {}),
    ...(p.madeByDp ? { madeByDp: true } : {}),
    ...p.extra,
  }));
  atomicWrite(path.join(dir, HUB_FILE), stableJson({ version: 1, name: hub.name, catalog: hub.catalog, projects, ...hub.extra }));
}

/** The project a new hub starts with: the demo model ("Demo bank"), so the home screen has something to open. */
export const DEMO_PROJECT_ID = "demo";
const DEMO_PROJECT_NAME = "Demo bank";

/**
 * Create a hub folder: `hub.json`, an empty catalog and the demo project (a made-up git history, as `dp init --demo`
 * gives). With `demo`, the demo hub's own projects are copied instead.
 */
export function initHub(dir: string, opts: { name?: string | null; demo?: boolean; copyDemo?: (dir: string) => void } = {}): string {
  const file = path.join(dir, HUB_FILE);
  if (fs.existsSync(file)) throw new HubError(`${file} already exists.`);
  fs.mkdirSync(dir, { recursive: true });
  if (opts.demo && opts.copyDemo) {
    opts.copyDemo(dir);
    return file;
  }
  const demoRoot = path.join(dir, DEMO_PROJECT_ID);
  // Made by dp only when its folder is new here: a folder that was already there may hold someone's files.
  const projects: HubProject[] = [{ id: DEMO_PROJECT_ID, path: DEMO_PROJECT_ID, name: DEMO_PROJECT_NAME, ...(present(demoRoot) ? {} : { madeByDp: true as const }) }];
  writeHubFile(dir, { version: 1, name: opts.name || path.basename(path.resolve(dir)), catalog: CATALOG_ID, projects });
  initProject(demoRoot, { demo: true, name: DEMO_PROJECT_NAME });
  try {
    const history = readDemoHistory(DEMO_DIR);
    if (history) writeDemoHistory(demoRoot, history);
  } catch {
    /* the demo's made-up history is a nicety: the project works without it */
  }
  initProject(path.join(dir, CATALOG_ID), { name: "Shared catalog" });
  return file;
}

/** The hub as the hub-level routes see it, plus the project apps. */
export class Hub {
  readonly dir: string;
  private file!: HubFile;
  private stamp = "";
  private apps = new Map<string, { root: string; app: Hono; ctx: Ctx }>();
  /** Per project: the catalog and project revisions last brought in step (HUB-07). */
  private syncKeys = new Map<string, string>();
  /** Catalog changes copied into projects, newest first. */
  readonly updates: CatalogUpdate[] = [];

  /** The hub's credentials (SEC-06), used by every project. */
  readonly credentials: CredentialStore;

  constructor(
    dir: string,
    /** The hub's options; each project's app gets them too (`load`), the request log included. */
    private readonly opts: ServerOptions,
    readonly auth: Auth,
  ) {
    this.dir = path.resolve(dir);
    this.credentials = new CredentialStore(this.dir, { keys: opts.keys, readOnly: opts.readOnly ?? false });
    if (!opts.readOnly) sealAtStart(this.credentials);
    this.reload();
    // Who may open a project made with "Only people I add" depends on hub.json, read live like the users file.
    auth.setProjectRules((id) => ({ onlyPeopleIAdd: this.onlyPeopleIAdd(id) }));
  }

  /** True when hub.json says the project was made with "Only people I add" (SEC-05). */
  onlyPeopleIAdd(id: string): boolean {
    this.reload();
    return this.file.projects.some((p) => p.id === id && p.onlyPeopleIAdd === true);
  }

  /** `hub.json` again when it changed on disk. A broken file keeps the last good one (and is logged). */
  private reload(): void {
    let st = "-";
    try {
      const s = fs.statSync(path.join(this.dir, HUB_FILE));
      st = `${s.mtimeMs}:${s.size}`;
    } catch {
      /* missing: readHubFile says so */
    }
    if (st === this.stamp) return;
    try {
      this.file = readHubFile(this.dir);
      this.stamp = st;
    } catch (e) {
      if (!this.file) throw e;
      logError(`Keeping the previous hub.json: ${(e as Error).message}`);
      this.stamp = st;
    }
  }

  get name(): string {
    this.reload();
    return this.file.name;
  }

  get catalogId(): string | null {
    this.reload();
    return this.file.catalog ? CATALOG_ID : null;
  }

  entries(): HubEntry[] {
    this.reload();
    const list: HubEntry[] = this.file.projects.map((p) => {
      const root = path.resolve(this.dir, p.path);
      return { id: p.id, name: p.name ?? "", path: p.path, root, catalog: false, onlyPeopleIAdd: p.onlyPeopleIAdd === true, ctx: () => this.load(p.id, root).ctx };
    });
    if (this.file.catalog) {
      const root = path.resolve(this.dir, this.file.catalog);
      list.push({ id: CATALOG_ID, name: "Shared catalog", path: this.file.catalog, root, catalog: true, onlyPeopleIAdd: false, ctx: () => this.load(CATALOG_ID, root).ctx });
    }
    return list;
  }

  /** Why the hub-wide reference notes are off, or null. */
  referenceOff(): string | null {
    return referenceOffReason(this.dir, this.file);
  }

  /** The project's app (built on first use; again if its folder in hub.json changed). */
  load(id: string, root: string): { app: Hono; ctx: Ctx } {
    const hit = this.apps.get(id);
    if (hit && hit.root === root) return hit;
    // Its folder changed: the old app's intercept points and paused calls go with it.
    if (hit) void hit.ctx.testing.close();
    // Each project keeps its own code folder (its own root), traces folder and comments.
    const catalog = id === CATALOG_ID ? () => null : () => this.catalogWorkspace();
    const built = buildApp(root, {
      ...this.opts,
      codeRoot: null,
      tracesDir: null,
      hubReferenceDir: this.referenceOff() ? null : hubReferencePath(this.dir),
      // Each project has its own testing session (its own `.dp/testing.json`). The catalog describes shared parts, not a running system.
      testingOff: id === CATALOG_ID ? "The shared catalog has no running system to test. Open a project." : null,
      usersFile: null,
      auth: this.auth,
      hub: true,
      catalog,
      projectId: id,
      credentials: this.credentials,
      // A hub never opens a file on the computer it runs on (Wave 16b, SEC-03): its pages offer Copy path only.
      opener: null,
    });
    const entry = { root, ...built };
    this.apps.set(id, entry);
    return entry;
  }

  /** Close every project's testing session: intercept points, paused calls, waiting pages. */
  async close(): Promise<void> {
    await Promise.all([...this.apps.values()].map((a) => a.ctx.testing.close()));
  }

  /** The catalog's main model (null: no catalog, or it cannot be loaded). */
  catalogWorkspace() {
    this.reload();
    if (!this.file.catalog) return null;
    try {
      const p = this.load(CATALOG_ID, path.resolve(this.dir, this.file.catalog)).ctx.project;
      p.reloadIfChanged();
      return p.workspace;
    } catch {
      return null;
    }
  }

  /**
   * Copy catalog changes into the projects' main models (HUB-07): every linked copy takes its catalog
   * element's name, description and technology as soon as the catalog's main model has them. Checked
   * on a project request once the person has passed its access check, on the hub pages for the projects the person
   * may open, and after each catalog change (every project: the change is the catalog's), cheaply (by revisions). Not on
   * a read-only server. Drafts get the change when they are applied, like any change made on main.
   * `only`: the project IDs to bring in step (null: every project).
   */
  syncCatalog(only: readonly string[] | null = null): void {
    if (this.opts.readOnly) return;
    this.reload();
    if (!this.file.catalog) return;
    let cat;
    try {
      cat = this.load(CATALOG_ID, path.resolve(this.dir, this.file.catalog)).ctx.project;
      cat.reloadIfChanged();
    } catch {
      return; // the catalog cannot be loaded: its card says so
    }
    const at = new Date().toISOString();
    const run = new Map<string, CatalogUpdate>();
    for (const p of this.file.projects) {
      if (only && !only.includes(p.id)) continue;
      let project;
      try {
        project = this.load(p.id, path.resolve(this.dir, p.path)).ctx.project;
        project.reloadIfChanged();
      } catch {
        continue;
      }
      const key = `${cat.revision}|${project.revision}`;
      if (this.syncKeys.get(p.id) === key) continue;
      // Look first on a copy, so a project with nothing to update is not written.
      if (syncCopies(structuredClone(project.workspace), cat.workspace).length) {
        try {
          const done = project.edit((ws) => syncCopies(ws, cat.workspace), false);
          for (const u of done) {
            const k = `${u.catalogId}|${u.fields.join(",")}`;
            const entry = run.get(k) ?? { at, catalogId: u.catalogId, name: u.name, fields: u.fields, projects: [] };
            entry.projects.push({ project: p.id, elementId: u.elementId });
            run.set(k, entry);
          }
        } catch (e) {
          logError(`Could not update the catalog copies in ${p.id}: ${(e as Error).message}`);
        }
      }
      this.syncKeys.set(p.id, `${cat.revision}|${project.revision}`);
    }
    if (run.size) {
      this.updates.unshift(...run.values());
      this.updates.splice(50);
    }
  }

  /** The listed project `id` (not the catalog): `ModelError` for the catalog, `NotFound` for an ID the hub does not list. */
  private listed(id: string, what: string): HubProject {
    this.reload();
    if (id === CATALOG_ID) throw new ModelError(`The shared catalog cannot be ${what}.`);
    const p = this.file.projects.find((x) => x.id === id);
    if (!p) throw new NotFound(`No project "${id}" in this hub.`);
    return p;
  }

  /** What removing project `id` with its files would delete (core/projectRemoval.ts), checked against the other projects and the catalog. */
  removalPlan(id: string): RemovalPlan {
    const p = this.listed(id, "removed");
    const others = [...this.file.projects.filter((x) => x.id !== id).map((x) => path.resolve(this.dir, x.path)), ...(this.file.catalog ? [path.resolve(this.dir, this.file.catalog)] : [])];
    return removalPlan(this.dir, p, others);
  }

  /**
   * Remove project `id` from the hub (HUB-05). The project is unlisted first (hub.json written without it; the other entries
   * and unknown fields kept), its app dropped and its testing session closed; then, with `deleteFiles`, the files of its
   * removal plan are deleted, and what was switched on for its folder on this computer (commit on apply) is forgotten. A failed delete never leaves a half-listed project: what could not be deleted is returned.
   * `expected`: the absolute paths the person was shown; when they differ from the plan now, `RemovalChanged` is thrown and
   * nothing is done. The users file's role assignments and `.dp/bmo.json` entries are left as they are (adding the folder
   * back with adopt gives people their roles back; a new model with this ID clears them, see `addProject`). One line on standard
   * error says who removed what, and whether the files were kept or deleted.
   */
  async removeProject(id: string, opts: { deleteFiles?: boolean; expected?: readonly string[]; who?: string | null } = {}): Promise<{ deleted: string[]; failed: { path: string; error: string }[] }> {
    const plan = this.removalPlan(id);
    if (opts.deleteFiles) {
      if (plan.refused) throw new ModelError(`The files cannot be deleted: ${plan.refused} Remove the project from the hub without deleting its files.`);
      const shown = opts.expected?.map((p) => path.resolve(p));
      if (shown && !sameList(shown, plan.paths)) throw new RemovalChanged();
    }
    // Unlisted in one synchronous step, so no request can open the project again in between.
    writeHubFile(this.dir, { ...this.file, projects: this.file.projects.filter((p) => p.id !== id) });
    this.reload();
    const loaded = this.apps.get(id);
    this.apps.delete(id);
    this.syncKeys.delete(id);
    if (loaded) {
      try {
        await loaded.ctx.testing.close();
      } catch (e) {
        logError(`Could not close the testing session of ${id}: ${(e as Error).message}`);
      }
    }
    if (opts.deleteFiles) forgetOnApply(plan.folder);
    const result = opts.deleteFiles ? deletePaths(plan.paths) : { deleted: [], failed: [] };
    const by = opts.who ?? "sign-in off";
    const files = opts.deleteFiles
      ? `deleted: ${result.deleted.join(", ") || "nothing"}${result.failed.length ? `; not deleted: ${result.failed.map((f) => `${f.path} (${f.error})`).join(", ")}` : ""}`
      : `files kept in ${plan.folder}`;
    logLine(`Removed project "${id}" from the hub ${this.dir} (by ${by}); ${files}`);
    return result;
  }

  /** The folders a new project can start from (HUB-01): none that `addProject` would refuse, and none of a listed project or the catalog. */
  folders(): HubFoldersAnswer {
    this.reload();
    return hubFolders(this.dir, (p) => addProblem(this.dir, p), [...this.file.projects.map((p) => p.path), ...(this.file.catalog ? [this.file.catalog] : [])]);
  }

  /** The main model of project `id` (not the catalog), as its routes read it: what "Start from a copy" copies. */
  sourceModel(id: string): CopySource {
    const p = this.listed(id, "copied");
    const { project, attachments } = this.load(id, path.resolve(this.dir, p.path)).ctx;
    project.reloadIfChanged();
    return { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions, attachments };
  }

  app(id: string): Hono {
    const e = this.entries().find((x) => x.id === id);
    if (!e) throw new NotFound(`No project "${id}" in this hub.`);
    const root = e.catalog ? path.resolve(this.dir, this.file.catalog!) : path.resolve(this.dir, e.path);
    return this.load(id, root).app;
  }

  /**
   * Add a project folder (a new empty or demo model, or a copy of `opts.copyFrom`) and list it in hub.json. A folder that
   * already holds a model is only taken as the project with `adopt` (the model there is kept as it is; the template is not
   * used); without it `ExistingModel` is thrown, so a person is asked first. A copy never adopts: a folder with a model is
   * refused. `onlyPeopleIAdd`: the project is listed with `"onlyPeopleIAdd": true` (people without a role of their own
   * there have no access). The project is listed with `"madeByDp": true` only when its folder did not exist before.
   *
   * `expectModel`: the caller means to use the model that is there, so a folder without one is refused. `brought`: the hash of
   * the settings in the folder's `.dp/` the person confirmed (`broughtSettings`); while the folder brings some and it is not
   * their hash, `BroughtSettings` is thrown, whatever the template. Every refusal comes before anything is written.
   *
   * `"copy"` copies only the model: the workspace, the sidecar and the decision records, written as any edit writes them, and
   * the stored files that model refers to (`AttachmentStore.copyFrom`; a file only a comment, a reference note or a draft
   * uses stays behind, and one the source does not hold or whose bytes do not match its name is left out). Not the role
   * definitions (the copy starts with the starter roles), comments, checklist, drafts, import review, `.dp/`, git history
   * or code.
   *
   * People's roles (HUB-05): when dp makes the model here (it did not adopt one), every person's own role for this ID is
   * taken out of the users file first (`clearProjectRoles`), so a new project inherits nobody's role from a removed
   * project of the same ID. An adopted model keeps them: that is how a removed project gets its people back.
   *
   * `beforeListing(root, adopted)`: run once the folder holds the model and before the project is listed in hub.json (so
   * before anyone can open it): "only people I add" gives the creator their role there in the users file; `adopted` says
   * the model was already there. `keepFiles`: the files it may change (the users file, when there is one, is always kept
   * as well). When it or the clearing throws, or hub.json cannot be written, the project is not listed and what this call
   * did is undone: each kept file gets its bytes back (or is removed when it did not exist), and what `initProject` made here
   * is removed: the first folder on the way to the project folder that did not exist before (all of it is new), or, in a
   * folder that existed, the parts of the model that did not exist before. Nothing that was there before is deleted, so
   * an adopted folder is never touched, and the same request can be sent again.
   */
  addProject(
    id: string,
    name: string,
    folder: string | null,
    template: "empty" | "demo" | "copy",
    adopt = false,
    beforeListing?: (root: string, adopted: boolean) => void,
    opts: {
      onlyPeopleIAdd?: boolean;
      keepFiles?: readonly string[];
      copyFrom?: CopySource;
      expectModel?: boolean;
      brought?: string | null;
    } = {},
  ): void {
    this.reload();
    if (template === "copy" && !opts.copyFrom) throw new ModelError("A copy needs the project to copy from.");
    if (!isProjectId(id)) throw new ModelError("A project ID uses lower-case letters, digits and dashes, and starts with a letter or digit.");
    if (id === CATALOG_ID || this.file.projects.some((p) => p.id === id)) throw new ModelError(`There is already a project "${id}".`);
    const rel = folder?.trim() || id;
    // From the browser: a new folder inside the hub only (hub.json itself may list folders elsewhere).
    const why = addProblem(this.dir, rel);
    if (why) throw new ModelError(`The project folder "${rel}" ${why}.`);
    const root = path.resolve(this.dir, rel);
    const entry: HubProject = {
      id,
      path: rel,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(opts.onlyPeopleIAdd ? { onlyPeopleIAdd: true as const } : {}),
      // dp makes this folder: a removal with files may delete all of it. Never for a folder that is already there.
      ...(present(root) ? {} : { madeByDp: true as const }),
    };
    const next: HubFile = { ...this.file, projects: [...this.file.projects, entry] };
    // Check the new layout before touching the disk.
    try {
      checkHub(this.dir, next);
    } catch (e) {
      if (e instanceof HubError) throw new ModelError(e.message);
      throw e;
    }
    const wsFile = path.join(root, ARCH_DIR, WORKSPACE_FILE);
    let made: string[] = [];
    const adopted = fs.existsSync(wsFile);
    if (opts.expectModel && !adopted) throw new ModelError(fill(TEXTS.noModel, { folder: rel }));
    if (adopted && template === "copy") throw new ModelError(`The folder "${rel}" already holds a model; a copy needs a new folder.`);
    if (adopted && !adopt) {
      let found = "";
      try {
        found = shownModelName(JSON.parse(fs.readFileSync(wsFile, "utf-8")));
      } catch {
        /* an unreadable model is still a model in the way */
      }
      throw new ExistingModel(rel, found);
    }
    const brings = broughtSettings(root, readNotSecret(root).entries);
    if (brings && opts.brought !== brings.hash) throw new BroughtSettings(rel, brings);
    if (!adopted) {
      const from = template === "copy" ? opts.copyFrom : undefined;
      // Every file the copied model refers to, with what it holds that dp cannot read (as no removal touches those either).
      const files = from ? [...new Set(refsInVersion(from.workspace, from.decisions, { unreadable: true }).map((r) => r.hash))] : [];
      made = newPaths(
        this.dir,
        root,
        files.flatMap((h) => from?.attachments.path(h) ?? []).map((f) => path.join(attachmentsPath(root), path.basename(f))),
      );
      try {
        initProject(root, { demo: template === "demo", name: name.trim() || id });
        if (from) {
          // The copy is named for the new project, not after its source, and starts with no finding acknowledged (as every copy, MOD-19)
          // and with nobody named on its ratings, whose stars it keeps (MOD-14).
          const model = { ...structuredClone(from.workspace), name: name.trim() || id };
          withoutProperties(model, [ACKS_KEY]);
          withoutRaters(model);
          new Project(root).write(model, structuredClone(from.sidecar), structuredClone(from.decisions));
          new AttachmentStore(attachmentsPath(root)).copyFrom(from.attachments, files);
        }
      } catch (e) {
        removePaths(made);
        throw e;
      }
    }
    const usersFile = this.auth.file;
    const keep = [...new Set([...(opts.keepFiles ?? []), ...(fs.existsSync(usersFile) ? [usersFile] : [])])];
    const kept = keep.map((f) => ({ file: f, text: fs.existsSync(f) ? fs.readFileSync(f) : null, mode: fs.existsSync(f) ? fs.statSync(f).mode & 0o777 : 0 }));
    try {
      if (!adopted) {
        try {
          clearProjectRoles(usersFile, id, projectScopes(this.entries()));
        } catch (e) {
          if (e instanceof UsersError) throw new ModelError(e.message);
          throw e;
        }
      }
      beforeListing?.(root, adopted);
      writeHubFile(this.dir, next);
    } catch (e) {
      for (const k of kept) {
        try {
          if (k.text === null) fs.rmSync(k.file, { force: true });
          else if (!fs.existsSync(k.file) || !fs.readFileSync(k.file).equals(k.text)) restoreFile(k.file, k.text, k.mode);
        } catch (u) {
          logError(`Could not put ${k.file} back after a failed new project: ${(u as Error).message}`);
        }
      }
      removePaths(made);
      throw e;
    }
    this.reload();
    if (!brings?.also) return;
    try {
      acceptOnApply(root); // the person said yes to it
    } catch (e) {
      logError(`The new project "${id}" does not commit when a draft is applied, though its folder says so and that was accepted: ${(e as Error).message}`);
    }
  }
}

/** `removeProject`: the files to delete are not the ones the person was shown (the route answers 409). */
export class RemovalChanged extends Error {
  constructor() {
    super("The files to delete changed since the list was shown. Look again.");
  }
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Write `bytes` back to `file` (atomically, with its old mode). */
function restoreFile(file: string, bytes: Buffer, mode: number): void {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.restore`);
  try {
    fs.writeFileSync(tmp, bytes, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** True when something (a file, a folder, a link, even a broken one) is at `p`. */
const present = (p: string): boolean => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/**
 * What making the model in `root` may add that is not there now, to remove when the new project is not listed: the first folder
 * on the way from the hub folder to `root` that does not exist (everything in it will be new), or, when `root` exists, the
 * parts of a model that do not exist in it yet (`architecture/` or its files and folders, the demo's `sample_code/` and
 * `traces/sample.jsonl`) and `files` (the attached files of a copy, listed one by one: their folder may be there with other
 * files in it). Never anything that exists now.
 */
function newPaths(hubDir: string, root: string, files: readonly string[]): string[] {
  const rel = path.relative(hubDir, root);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    let at = hubDir;
    for (const part of rel.split(path.sep)) {
      at = path.join(at, part);
      if (!present(at)) return [at];
    }
  } else if (!present(root)) return [];
  const arch = path.join(root, ARCH_DIR);
  const traces = path.join(root, "traces");
  const demoParts = [path.join(root, "sample_code"), present(traces) ? path.join(traces, "sample.jsonl") : traces];
  const model = present(arch) ? [WORKSPACE_FILE, SIDECAR_FILE, DECISIONS_DIR, "drafts", ATTACHMENTS_DIR].map((f) => path.join(arch, f)) : [arch];
  return [...model, ...demoParts, ...files].filter((p) => !present(p));
}

/** Remove what `newPaths` listed (each was not there before; a failure is logged, not thrown). */
function removePaths(paths: readonly string[]): void {
  for (const p of paths) {
    try {
      fs.rmSync(p, { recursive: true, force: true });
    } catch (e) {
      logError(`Could not remove ${p} after a failed new project: ${(e as Error).message}`);
    }
  }
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** What a new project can start with (`template` of `POST /api/hub/projects`; left out: empty). */
const TEMPLATES = ["empty", "demo", "copy"] as const;

/** The hub's app: sign-in, hub routes and the UI here; project routes passed on by `X-DP-Project`. `opts.requestLog`: this
 *  app writes the lines of the requests it answers itself, and each project's app those of the requests passed on to it. */
export function createHubApp(dir: string, opts: ServerOptions = {}): { app: Hono; hub: Hub } {
  const hubDir = path.resolve(dir);
  const readOnly = opts.readOnly ?? false;
  const auth = new Auth(hubDir, { usersFile: opts.usersFile, readOnly, codeRoot: hubDir, now: opts.now, limits: opts.authLimits });
  const hub = new Hub(hubDir, opts, auth);
  // BMO's `allowedRoles` of before Wave 26 becomes `bmo.run` in the projects' roles, once (not on a read-only server).
  if (!readOnly)
    migrateAllowedRoles(
      hubDir,
      hub.entries().map((e) => ({ id: e.id, root: e.root })),
    );
  const app = new Hono();
  onError(app);
  // First, as in a project's app: the log context (no project: the hub's own routes belong to none) and the request line,
  // which is not written for a request passed on to a project (`markForwarded` below): the project's app writes that one.
  app.use("*", requestLog({ project: null, write: opts.requestLog }));
  installProtection(app, { allowedHosts: opts.allowedHosts });
  app.use("/api/*", auth.authenticate);
  app.use("/api/*", logPerson);
  auth.register(app);

  const hubCtx: HubCtx = {
    mode: "hub",
    name: () => hub.name,
    dir: hubDir,
    auth,
    readOnly,
    entries: () => hub.entries(),
    sync: (projects) => hub.syncCatalog(projects),
    updates: () => hub.updates,
    folders: () => hub.folders(),
    now: opts.now ?? Date.now,
    get catalogId() {
      return hub.catalogId;
    },
  };
  registerHub(app, hubCtx);
  registerCredentials(app, hubCtx, hub.credentials, opts.fetch ?? ((url, init) => fetch(url, init)));
  registerHubBmo(app, hubCtx, hub.credentials, !!opts.bmoBackend, opts.fetch, opts.bmoCommand);
  // The accounts are the hub's (one users file for every project): answered here, before requests go to a project.
  registerPeople(app, hubCtx);
  registerHelpSearch(app); // the help search needs no project: it works on the hub pages too

  app.post("/api/hub/projects", async (c) => {
    needAdmin(hubCtx, c);
    const b = await objBody(c);
    const id = typeof b.id === "string" ? b.id.trim() : "";
    const template = TEMPLATES.find((t) => t === (b.template ?? "empty"));
    if (!template) throw new HttpError(422, `"template" must be one of ${TEMPLATES.join(", ")}.`);
    if (b.expectModel !== undefined && typeof b.expectModel !== "boolean") throw new HttpError(422, '"expectModel" must be true or false.');
    if (b.brought !== undefined && b.brought !== null && typeof b.brought !== "string") throw new HttpError(422, '"brought" must be the hash the answer about the folder\'s settings gave.');
    const copyFrom = template === "copy" ? copySource(c, b.from) : undefined;
    if (b.onlyPeopleIAdd !== undefined && typeof b.onlyPeopleIAdd !== "boolean") throw new HttpError(422, '"onlyPeopleIAdd" must be true or false.');
    // "Only people I add" (SEC-05): refused with sign-in off, where there are no people to keep out (the option would
    // promise a privacy it cannot give: turning sign-in on later gives everyone their role everywhere).
    const creator = b.onlyPeopleIAdd === true ? whoOf(hubCtx, c).user?.name : null;
    if (b.onlyPeopleIAdd === true && (!auth.loginRequired || !creator)) throw new HttpError(422, ONLY_PEOPLE_I_ADD_OFF);
    const done: { only: OnlyPeopleIAdd | null } = { only: null };
    // The project is listed with "onlyPeopleIAdd": true, so nobody without a role of their own there can open it, now or
    // after they are added; the creator's role there is written before it is listed (and taken back if it cannot be).
    const restrict = creator
      ? (root: string, adopted: boolean) => {
          const scopes = [...projectScopes(hub.entries()), { id, roles: rolesFor(root), onlyPeopleIAdd: true }];
          try {
            // Adopting a model (a removed project added back): the people who had a role of their own there keep it.
            done.only = onlyPeopleIAdd(auth.file, id, creator, scopes, { keepOthers: adopted });
          } catch (e) {
            if (e instanceof UsersError) throw new HttpError(422, e.message);
            throw e;
          }
        }
      : undefined;
    try {
      hub.addProject(id, typeof b.name === "string" ? b.name : "", typeof b.path === "string" ? b.path : null, template, b.adopt === true, restrict, {
        onlyPeopleIAdd: !!creator,
        keepFiles: creator ? [auth.file] : [],
        copyFrom,
        expectModel: b.expectModel === true,
        brought: typeof b.brought === "string" ? b.brought : null,
      });
    } catch (e) {
      // The page asks the person and sends the request again with `adopt`.
      if (e instanceof ExistingModel) return c.json({ detail: e.message, existing: true, folder: e.folder, workspaceName: e.workspaceName } satisfies ExistingModelAnswer, 409);
      // ... and again with `brought`, once the person has seen what the folder's own settings change.
      if (e instanceof BroughtSettings) return c.json({ detail: e.message, brought: true, folder: e.folder, ...e.what } satisfies BroughtSettingsAnswer, 409);
      throw e;
    }
    const o = done.only;
    return c.json({ id, onlyPeopleIAdd: o ? { role: o.role.id, roleName: o.role.name, noAccess: o.noAccess } : null } satisfies NewProjectAnswer);
  });

  /**
   * The model a new project copies (`template: "copy"`, `from`): a listed project other than the catalog, that the person may
   * open, and whose model their role there sees in full (a copy of part of it would silently differ).
   */
  function copySource(c: Context, from: unknown) {
    if (typeof from !== "string" || !from.trim()) throw new HttpError(422, 'A copy needs "from": the ID of the project to copy.');
    const src = hub.entries().find((e) => e.id === from.trim() && !e.catalog);
    if (!src) throw new HttpError(422, from.trim() === CATALOG_ID ? "The shared catalog cannot be copied." : `No project "${from.trim()}" in this hub to copy.`);
    const user = whoOf(hubCtx, c).user?.name;
    if (user) {
      if (!auth.canSee(user, src.id, src.root)) throw new HttpError(403, `You cannot open project ${src.id}.`);
      if (auth.access(user, src.id, src.root)?.cannotSee.length) throw new HttpError(403, `Your role in ${src.id} cannot see part of its model, so a copy would silently leave it out.`);
    }
    try {
      return hub.sourceModel(src.id);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(422, `Project ${src.id} cannot be copied: its model cannot be loaded (${(e as Error).message}).`);
    }
  }

  /** A path of a removal plan as the page shows it: relative to the hub folder when inside it, otherwise absolute. */
  const shown = (p: string) => {
    const rel = path.relative(hubDir, p);
    return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : p;
  };

  app.get("/api/hub/projects/:id/removal", (c) => {
    needAdmin(hubCtx, c);
    const id = c.req.param("id");
    const plan = hub.removalPlan(id);
    const e = hub.entries().find((x) => x.id === id)!;
    return c.json({
      id,
      name: e.name,
      folder: e.path,
      madeByDp: plan.madeByDp,
      whole: plan.whole,
      onlyPeopleIAdd: e.onlyPeopleIAdd === true,
      paths: plan.paths.map(shown),
      refused: plan.refused,
    } satisfies ProjectRemovalPreview);
  });

  app.delete("/api/hub/projects/:id", async (c) => {
    needAdmin(hubCtx, c);
    const id = c.req.param("id");
    const raw = await readBody(c);
    if (raw !== null && !isObj(raw)) throw new HttpError(422, "The request body must be a JSON object.");
    const b = raw ?? {};
    if (b.deleteFiles !== undefined && typeof b.deleteFiles !== "boolean") throw new HttpError(422, '"deleteFiles" must be true or false.');
    if (b.paths !== undefined && (!Array.isArray(b.paths) || b.paths.some((p) => typeof p !== "string"))) throw new HttpError(422, '"paths" must be a list of the paths the removal preview gave.');
    // What was shown is what goes: deleting files needs the list the person saw.
    if (b.deleteFiles === true && b.paths === undefined) throw new HttpError(422, 'Deleting the files needs "paths": the list the removal preview gave.');
    const expected = Array.isArray(b.paths) ? (b.paths as string[]).map((p) => path.resolve(hubDir, p)) : undefined;
    try {
      const done = await hub.removeProject(id, { deleteFiles: b.deleteFiles === true, expected, who: whoOf(hubCtx, c).user?.name ?? null });
      return c.json({ removed: id, deleted: done.deleted.map(shown), failed: done.failed.map((f) => ({ path: shown(f.path), error: f.error })) } satisfies ProjectRemovalAnswer);
    } catch (e) {
      if (e instanceof RemovalChanged) throw new HttpError(409, e.message);
      throw e;
    }
  });

  registerHubReference(app, hubCtx, new ReferenceStore(hubReferencePath(hubDir), "hub", { readOnly }), () => hub.referenceOff());

  // Everything else under /api/ belongs to one project.
  app.all("/api/*", async (c) => {
    const id = c.req.header("x-dp-project")?.trim();
    if (!id) throw new HttpError(422, "This server serves several projects: say which one with the X-DP-Project header.");
    const target = hub.app(id);
    const req = c.req.raw;
    // The body goes on as bytes, never decoded: an upload is a file (passed on as a stream, so the project's store cuts
    // it off at its limit and nothing here holds it in memory); any other body was read once as JSON text above (the
    // JSON-only check) and goes on as those bytes.
    const upload = isUpload(c);
    const body = SAFE.has(req.method) ? undefined : upload ? req.body : await c.req.arrayBuffer();
    // A project works on a model with the catalog's latest shared fields; a catalog change reaches every project.
    // Only for a person who may open the project (the same check its app makes first, `projectAccess`): a person with no
    // access there never causes a write in it (HUB-07).
    const entry = hub.entries().find((e) => e.id === id)!;
    if (id !== CATALOG_ID && auth.canSee(c.get("dpWho")?.user?.name, id, entry.root)) hub.syncCatalog([id]);
    // `duplex` is required with a stream body (and missing from the DOM types).
    // The signal goes on too, so a run or a plan the person gave up stops in a hub as it does for one project.
    const init = { method: req.method, headers: req.headers, body, signal: req.signal, ...(upload && body ? { duplex: "half" } : {}) } as RequestInit;
    // Made before the mark: a request that cannot be passed on (`new Request` refuses TRACE, CONNECT and TRACK) never
    // reaches the project's app, so the hub's own line must still be written.
    const forwarded = new Request(req.url, init);
    // The project's app writes this request's line (with its project ID); the hub's request log writes none (requestLog.ts).
    markForwarded(c);
    const res = await target.fetch(forwarded, c.env);
    if (id === CATALOG_ID && !SAFE.has(req.method)) hub.syncCatalog();
    // The project's app chose this answer's policy (an attachment's sandbox, or the app's own): the hub's secureHeaders
    // would set the app's over it, so it is put back (requestProtection.ts).
    const csp = res.headers.get("content-security-policy");
    if (csp) c.set("dpOwnCsp", csp);
    return res;
  });

  registerUi(app);
  return { app, hub };
}

/**
 * The demo hub (`demo/hub/`): copied into a new hub folder, never over existing files. The copy's `hub.json` (when it is
 * new) marks the projects whose folders the copy created as made by dp; the shipped `demo/hub/hub.json` carries no flag,
 * so serving the demo hub in place never deletes its folders whole.
 */
export function copyDemoHub(dir: string): void {
  const src = path.join(DEMO_DIR, "hub");
  if (!fs.existsSync(path.join(src, HUB_FILE))) throw new HubError("This installation has no demo hub.");
  const hubNew = !present(path.join(dir, HUB_FILE));
  const listed = readHubFile(src).projects;
  const fresh = new Set(listed.filter((p) => !present(path.resolve(dir, p.path))).map((p) => p.id));
  fs.cpSync(src, dir, { recursive: true, force: false, errorOnExist: false });
  if (!hubNew || !fresh.size) return;
  const copied = readHubFile(dir);
  writeHubFile(dir, { ...copied, projects: copied.projects.map((p) => (fresh.has(p.id) ? { ...p, madeByDp: true as const } : p)) });
}

/**
 * The result of `dp check --hub`. The findings, stale acknowledgements and unchecked rules of each project that could be
 * loaded (the catalog included), in the hub file's order; `acknowledged` is their total. With `comments` asked for, the
 * comment counts too.
 */
export interface HubCheckResult extends Pick<CheckResult, "errors" | "warnings" | "infos" | "comments" | "acknowledged"> {
  commentsByProject?: Record<string, CommentCounts>;
  findingsByProject: Record<string, CheckResult["findings"]>;
  staleByProject: Record<string, CheckResult["stale"]>;
  notCheckedByProject: Record<string, CheckResult["notChecked"]>;
}

/** `dp check --hub`: every project and the catalog, each message prefixed with the project. */
export function checkHubFolder(dir: string, opts: CheckOptions = {}): HubCheckResult {
  const file = readHubFile(dir);
  const errors: string[] = [];
  const warnings: string[] = [];
  const infos: string[] = [];
  const commentsByProject: Record<string, CommentCounts> = {};
  const findingsByProject: HubCheckResult["findingsByProject"] = {};
  const staleByProject: HubCheckResult["staleByProject"] = {};
  const notCheckedByProject: HubCheckResult["notCheckedByProject"] = {};
  let acknowledged = 0;
  const roots = [...file.projects.map((p) => [p.id, path.resolve(dir, p.path)] as const), ...(file.catalog ? [[CATALOG_ID, path.resolve(dir, file.catalog)] as const] : [])];
  for (const [id, root] of roots) {
    try {
      const project = new Project(root);
      const r = checkProject(project, { ...opts, keyCode: projectCodeGate(project) });
      errors.push(...r.errors.map((e) => `[${id}] ${e}`));
      warnings.push(...r.warnings.map((w) => `[${id}] ${w}`));
      infos.push(...r.infos.map((i) => `[${id}] ${i}`));
      if (r.comments) commentsByProject[id] = r.comments;
      findingsByProject[id] = r.findings;
      staleByProject[id] = r.stale;
      notCheckedByProject[id] = r.notChecked;
      acknowledged += r.acknowledged;
    } catch (e) {
      errors.push(`[${id}] The model cannot be loaded: ${(e as Error).message}`);
    }
  }
  const all = { errors, warnings, infos, acknowledged, findingsByProject, staleByProject, notCheckedByProject };
  return opts.comments ? { ...all, commentsByProject } : all;
}

/**
 * A hub of projects (HUB-04): `dp serve --hub DIR` serves several project folders from one server.
 *
 *   DIR/hub.json            {"version": 1, "name": "...", "catalog": "catalog", "projects": [{"id", "path", "name"?, "codeRoot"?, "onlyPeopleIAdd"?, "madeByDp"?, "gitByDp"?}]}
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
 * the whole folder (core/projectRemoval.ts); without it only `architecture/` and `.dp/` may go, and a git repository that dp made
 * for the project: `"gitByDp"` is the ID that is in it too (core/ownRepository.ts). `"codeRoot"` is the project's code folder, relative
 * to the hub or absolute (core/codeFolder.ts); without it the code is in the project's own folder. Fields dp does not know, at the top
 * and on each project, are kept as they are when dp writes the file.
 *
 * The code folder is worked out from `hub.json` whenever a project's app is asked for (`Hub.load`), and the app is built again when the
 * answer changed. A folder that cannot be used never stops the hub: that project has no code then, and says why.
 */

import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Hono, type Context } from "hono";
import { caseInsensitiveDisk, isHidden, isObj, present, realLoose, stableJson } from "../core/util.js";
import { codeFolderNow, inPrivateFolder, type CodePlace } from "../core/codeFiles.js";
import {
  acceptCodeFolders,
  belowCommon,
  chooseCodeFolder,
  CODE_OFF_FOR_OTHERS,
  codeAnswer,
  codeFoldersOfOthers,
  codeToKeep,
  lookOnce,
  OWN_FOLDER,
  problemSaid,
  SharedCode,
  sharedWith,
  shownFolder,
  takenAsCode,
  type CodeAnswer,
  type CodeChoice,
  type CodeProblem,
  type HubPlaces,
} from "../core/codeFolder.js";
import { confirmedFolders, confirmFolder, forgetFolder, namedFolder, type ConfirmedFolder } from "../core/codeFolderRecord.js";
import { ACKS_KEY } from "../core/ackData.js";
import { CONTRACT_SEEN_KEY } from "../core/contractData.js";
import { ModelError, withoutProperties, withoutRaters } from "../core/modelEdits.js";
import { hubReferencePath, ReferenceStore } from "../core/reference.js";
import { clearProjectRoles, isProjectId, onlyPeopleIAdd, UsersError, usersPath, type OnlyPeopleIAdd } from "../core/users.js";
import { projectScopes, rolesFor } from "../core/roles.js";
import { CATALOG_NO_LINES } from "../core/rules/c4.js";
import { syncCopies } from "../core/catalog.js";
import { CredentialStore } from "../core/credentials.js";
import { checkProject, type CheckOptions, type CheckResult } from "../core/cliReports.js";
import { acceptOnApply, forgetOnApply } from "../core/commitSetting.js";
import { broughtSettings, COMMITS_ON_APPLY, hubFolders, shownModelName, type Brought } from "../core/hubFolders.js";
import { repositoryOf } from "../core/gitPlace.js";
import { forgetPrograms } from "../core/gitPrograms.js";
import { forgetRemote } from "../core/gitRemote.js";
import { gitRunsIn } from "../core/gitWriteRun.js";
import { forgetMcp } from "../core/mcpAccept.js";
import { keepFiles, newPaths, removePaths } from "../core/newProjectFiles.js";
import { isMadeId, makeOwnRepository, ownRepositoryProblem } from "../core/ownRepository.js";
import { deletePaths, insideFolder, nameInside, removalPlan, type RemovalPlan } from "../core/projectRemoval.js";
import { logError, logLine } from "../core/logContext.js";
import type { Sidecar } from "../core/designPerspectivesFile.js";
import { UnreadableFile, type Workspace } from "../core/workspace.js";
import type {
  BroughtSettingsAnswer,
  CatalogUpdate,
  CommentCounts,
  Decision,
  ExistingModelAnswer,
  HubFoldersAnswer,
  HubProjectSettings,
  NewProjectAnswer,
  ProjectRemovalAnswer,
  ProjectRemovalPreview,
} from "../shared/types.js";
import { ARCH_DIR, atomicWrite, DEMO_DIR, initProject, NotFound, Project, WORKSPACE_FILE } from "../core/project.js";
import { attachmentsPath, AttachmentStore } from "../core/attachments.js";
import { refsInVersion } from "../core/attachmentRefs.js";
import { readDemoHistory, writeDemoHistory } from "../demo/demoHistory.js";
import { agentOptions, authFor, keepsHouse } from "./agentAuth.js";
import { answeringRoute, type Auth } from "./auth.js";
import { needsWhole } from "./readFilters.js";
import { NEEDS_WHOLE } from "../shared/hidingWords.js";
import { buildApp, onError, type ServerOptions } from "./app.js";
import type { Ctx, InRepository } from "./routeContext.js";
import { installProtection, isUpload } from "./requestProtection.js";
import { logPerson, markForwarded, requestLog } from "./requestLog.js";
import { registerHubBmo } from "./routes/bmo.js";
import { migrateAllowedRoles } from "../assistant/settings.js";
import { projectCodeGate } from "../assistant/fileGate.js";
import { readNotSecret } from "../assistant/notSecret.js";
import { dropIndexOf } from "../assistant/retrieval/store.js";
import { clearLeftCalls } from "../assistant/waitingCall.js";
import { fill } from "../import/interviewFamilies.js";
import { TEXTS } from "../import/interviewTexts.js";
import { catalogSeen, hasRuleIn, needAdmin, registerCredentials, registerHub, ruleAnywhere, whoIn, whoOf, type HubCtx, type HubEntry } from "./routes/hub.js";
import { registerHelpSearch } from "./routes/help.js";
import { registerPeople } from "./routes/people.js";
import { atThisComputer, codeFolderAsked, codeFolderRefused, registerHubSettings } from "./routes/hubSettings.js";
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
    const parts = [
      ...(what.roles.length ? ["accepted roles"] : []),
      ...(what.notSecret.length ? ['a "not a secret" list'] : []),
      ...(what.also ?? []).map((s) => (s === COMMITS_ON_APPLY ? "commits when a draft is applied" : "an address proposed for the remote")),
    ];
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
    super(`The folder "${folder}" brings its own settings for dP in .dp/: ${list}. They would count as if someone had accepted them here, so look at them first.`);
  }
}

/** One project of hub.json. */
export interface HubProject {
  id: string;
  path: string;
  name?: string;
  /** The folder of its code, relative to the hub or absolute (left out: the project's own folder). */
  codeRoot?: string;
  /** Made with "Only people I add": people without a role of their own there have no access (written only when true). */
  onlyPeopleIAdd?: true;
  /** dp created the project folder, so removing the project with its files may delete all of it (written only when true). */
  madeByDp?: true;
  /** dp made the git repository in the project folder: the ID in `.git/dp-made` (written only when there). */
  gitByDp?: string;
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
const PROJECT_KEYS = ["id", "path", "name", "codeRoot", "onlyPeopleIAdd", "madeByDp", "gitByDp"];

/** The fields of `o` that are not in `known` (undefined when there are none). */
function extraOf(o: Record<string, unknown>, known: readonly string[]): Record<string, unknown> | undefined {
  const rest = Object.entries(o).filter(([k]) => !known.includes(k));
  return rest.length ? Object.fromEntries(rest) : undefined;
}

/** Comparison of resolved folders: `fold` (a disk that ignores letter case) compares ignoring case. */
const fold = (p: string, ci: boolean) => (ci ? p.toLowerCase() : p);
const inside = insideFolder;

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
      return `holds "${at}", which dP cannot read`;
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
    if (kindAt(path.join(root, f)) === "other") return `holds "${f}" as a file, where dP needs a folder`;
  }
  return kindAt(path.join(root, ARCH_DIR, WORKSPACE_FILE)) === "dir" ? `holds "${ARCH_DIR}/${WORKSPACE_FILE}" as a folder, where dP needs a file` : null;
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
    if (p.gitByDp !== undefined && !isMadeId(p.gitByDp)) throw new HubError(`Project "${p.id}" in ${file}: "gitByDp" must be the 32 characters that dP wrote there.`);
    // Whether the folder can be used is another question, asked when the project is opened (core/codeFolder.ts).
    if (p.codeRoot !== undefined && (typeof p.codeRoot !== "string" || !p.codeRoot.trim())) throw new HubError(`Project "${p.id}" in ${file}: "codeRoot" must be the path of a folder.`);
    ids.add(p.id);
    const extra = extraOf(p, PROJECT_KEYS);
    out.projects.push({
      id: p.id,
      path: p.path,
      ...(typeof p.name === "string" && p.name.trim() ? { name: p.name.trim() } : {}),
      ...(p.codeRoot !== undefined ? { codeRoot: p.codeRoot } : {}),
      ...(p.onlyPeopleIAdd === true ? { onlyPeopleIAdd: true as const } : {}),
      ...(p.madeByDp === true ? { madeByDp: true as const } : {}),
      ...(p.gitByDp !== undefined ? { gitByDp: p.gitByDp } : {}),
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

/** Write hub.json: the known fields in a fixed order, each optional one only where it is set, then the unknown ones. */
export function writeHubFile(dir: string, hub: HubFile): void {
  const projects = hub.projects.map((p) => ({
    id: p.id,
    path: p.path,
    ...(p.name ? { name: p.name } : {}),
    ...(p.codeRoot !== undefined ? { codeRoot: p.codeRoot } : {}),
    ...(p.onlyPeopleIAdd ? { onlyPeopleIAdd: true } : {}),
    ...(p.madeByDp ? { madeByDp: true } : {}),
    ...(p.gitByDp !== undefined ? { gitByDp: p.gitByDp } : {}),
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

/** A project's app, with the folder and the code folder it was built for (`usedCode`). */
interface LoadedProject {
  root: string;
  code: string;
  app: Hono;
  ctx: Ctx;
}

/** What an app is built for: another answer, another app. */
const usedCode = (c: CodeAnswer): string => (c.kind === "own" ? "own" : c.kind === "folder" ? `folder ${c.real}` : `off ${c.problem.plain}`);

/** A code folder that could not be used is looked at again after this long (milliseconds). */
const LOOK_AGAIN = 2000;

/** The hub as the hub-level routes see it, plus the project apps. */
export class Hub {
  readonly dir: string;
  private file!: HubFile;
  private stamp = "";
  private apps = new Map<string, LoadedProject>();
  /** The code folder of each project that names one, as `codeOf` last worked it out, for which `hub.json` and when. */
  private codes = new Map<string, { file: HubFile; at: number; answer: CodeAnswer }>();
  /** The hub's folders as `codeOf` last saw them, for the same: with many projects, each is compared with all of them. */
  private seen: { at: number; hub: HubPlaces } | null = null;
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
    this.credentials = new CredentialStore(this.dir, { keys: opts.keys, readOnly: !keepsHouse(opts) });
    if (keepsHouse(opts)) sealAtStart(this.credentials);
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
      return {
        id: p.id,
        name: p.name ?? "",
        path: p.path,
        root,
        catalog: false,
        onlyPeopleIAdd: p.onlyPeopleIAdd === true,
        ctx: () => this.load(p.id, root).ctx,
        codeProblem: () => this.codeProblem(p.id),
      };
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

  /** The hub as the rules for code folders see it (core/codeFolder.ts), looked at now and for one answer. */
  private places(file: HubFile = this.file): HubPlaces {
    return lookOnce({ dir: this.dir, usersFile: this.auth.file, file });
  }

  /**
   * The code folder of a listed project. The disk is not asked on every request: a folder that can be used is looked at again when
   * `hub.json` changes, and one that cannot also on later requests, so that a disk that was put back is found without a restart.
   */
  private codeOf(id: string): CodeAnswer {
    const now = (this.opts.now ?? Date.now)();
    const fresh = (at: number): boolean => now >= at && now - at < LOOK_AGAIN;
    const hit = this.codes.get(id);
    if (hit?.file === this.file && (hit.answer.kind !== "off" || fresh(hit.at))) return hit.answer;
    if (this.seen?.hub.file !== this.file || !fresh(this.seen.at)) this.seen = { at: now, hub: this.places() };
    const answer = codeAnswer(this.seen.hub, id);
    this.codes.set(id, { file: this.file, at: this.seen.at, answer }); // as old as the look it came from
    return answer;
  }

  /** Why a listed project has no code, or null. A folder that could be used can be gone since: the project's app stays, and its reads say so too. */
  private codeProblem(id: string): CodeProblem | null {
    const code = this.codeOf(id);
    if (code.kind === "off") return code.problem;
    if (code.kind === "own") return null;
    const now = codeFolderNow({ codeRoot: code.real, codeReal: code.real });
    return now === null ? null : { text: now.replace("The code folder", `The code folder ${code.real}`), plain: CODE_OFF_FOR_OTHERS };
  }

  /** The next `codeOf` of a project asks the disk and the record again. */
  private lookAgain(id: string): void {
    this.codes.delete(id);
    this.seen = null;
  }

  private fits(hit: LoadedProject, id: string, root: string): boolean {
    return hit.root === root && hit.code === usedCode(this.codeOf(id));
  }

  /** What of this hub lies in the git repository at the shared folder `common` (routes/push.ts). Starts no program. */
  private inRepository(common: string): InRepository {
    const holds = (dir: string): boolean => repositoryOf(dir) === common;
    return { projects: this.entries().flatMap(({ id, name, root }) => (holds(root) ? [{ id, name: name || id, root }] : [])), hub: holds(this.dir) };
  }

  /** The project's app (built on first use; again if its folder in hub.json changed, or what `codeOf` says of its code folder). */
  load(id: string, root: string): LoadedProject {
    const hit = this.apps.get(id);
    if (hit && this.fits(hit, id, root)) return hit;
    // The old app's intercept points and paused calls go with it. Whoever can wait lets go of it first (`letGo`).
    if (hit) void this.closeTesting(id, hit);
    const code = this.codeOf(id);
    // Each project keeps its own traces folder and comments.
    // The catalog as the person of the request sees it: what is not there for them reads as what was never there (Wave 19).
    const catalog = id === CATALOG_ID ? () => null : () => this.catalogWorkspace(built.ctx.sel().person);
    const built = buildApp(root, {
      ...this.opts,
      codeRoot: codeServed(code),
      tracesDir: null,
      hubReferenceDir: this.referenceOff() ? null : hubReferencePath(this.dir),
      // Each project has its own testing session (its own `.dp/testing.json`). The catalog describes shared parts, not a running system.
      testingOff: id === CATALOG_ID ? "The shared catalog has no running system to test. Open a project." : null,
      noLinesExpected: id === CATALOG_ID ? CATALOG_NO_LINES : undefined,
      usersFile: null,
      auth: this.auth,
      hub: true,
      catalog,
      projectId: id,
      inRepository: (common) => this.inRepository(common),
      ruleInHub: (person) => hasRuleIn({ mode: "hub", auth: this.auth, entries: () => this.entries() }, person),
      credentials: this.credentials,
      // A hub never opens a file on the computer it runs on (Wave 16b, SEC-03): its pages offer Copy path only.
      opener: null,
    });
    const entry: LoadedProject = { root, code: usedCode(code), ...built };
    this.apps.set(id, entry);
    return entry;
  }

  private async closeTesting(id: string, loaded: LoadedProject): Promise<void> {
    try {
      await loaded.ctx.testing.close();
    } catch (e) {
      logError(`Could not close the testing session of ${id}: ${(e as Error).message}`);
    }
  }

  /** Let go of an app that `load` would build again, once its intercept points are closed: the next one may open the same ports. */
  private async letGo(id: string, root: string): Promise<void> {
    const hit = this.apps.get(id);
    if (!hit || this.fits(hit, id, root)) return;
    await this.closeTesting(id, hit);
    if (this.apps.get(id) === hit) this.apps.delete(id);
  }

  /** Close every project's testing session: intercept points, paused calls, waiting pages. */
  async close(): Promise<void> {
    await Promise.all([...this.apps.values()].map((a) => a.ctx.testing.close()));
  }

  /** The catalog's main model as a person sees it (null: no catalog, or it cannot be loaded). `person`: null when sign-in is off. */
  private catalogWorkspace(person: string | null): Workspace | null {
    try {
      this.entries()
        .find((e) => e.catalog)
        ?.ctx()
        .project.reloadIfChanged();
      return catalogSeen({ mode: "hub", auth: this.auth, entries: () => this.entries() }, person);
    } catch {
      return null;
    }
  }

  /**
   * Copy catalog changes into the projects' main models (HUB-07): every linked copy takes its catalog
   * element's name, description and technology as soon as the catalog's main model has them. Checked
   * on a project request once the person has passed its access check, on the hub pages for the projects the person
   * may open, and after each catalog change (every project: the change is the catalog's), cheaply (by revisions). Not on
   * a read-only server, nor in an agent's app. Drafts get the change when they are applied, like any change made on main.
   * `only`: the project IDs to bring in step (null: every project).
   */
  syncCatalog(only: readonly string[] | null = null): void {
    if (!keepsHouse(this.opts)) return;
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
    return this.planFor(this.listed(id, "removed"));
  }

  /** The plan for an entry of `hub.json`; one that is not in it any more has every project listed now as another one, also one with its ID. */
  private planFor(p: HubProject): RemovalPlan {
    const code = codeToKeep(this.places(), p);
    const others = [...this.file.projects.filter((x) => x !== p).map((x) => path.resolve(this.dir, x.path)), ...(this.file.catalog ? [path.resolve(this.dir, this.file.catalog)] : []), ...code.others];
    return removalPlan(this.dir, p, others, code.own);
  }

  /**
   * Remove project `id` from the hub (HUB-05). The project is unlisted first (hub.json written without it; the other entries
   * and unknown fields kept), its app dropped and its testing session closed; then, with `deleteFiles`, the files of its
   * removal plan are deleted, and what was switched on for its folder on this computer (commit on apply, what an agent may ask for, and the
   * programs and the remote of a repository that goes) is forgotten. A failed delete never leaves a half-listed project: what could not be deleted is returned.
   * `expected`: the absolute paths the person was shown, and `historyState` the state of a history that goes too (null: nothing was
   * committed yet); when they differ from the plan now, `RemovalChanged` is thrown and nothing is done. Nor is it while dp runs git in the
   * project's repository. Closing the testing session takes a moment in which others go on working, so the plan is made again right before
   * the delete: when it is another one by then, no file is deleted, and each path is returned with that reason.
   * What this computer recorded of the project's code folder goes with every removal; that folder is never deleted. The users file's role
   * assignments and `.dp/bmo.json` entries are left as they are (adding the folder back with adopt gives people their roles back; a new
   * model with this ID clears them, see `addProject`). One line on standard error says who removed what, and whether the files were kept
   * or deleted.
   */
  async removeProject(
    id: string,
    opts: { deleteFiles?: boolean; expected?: readonly string[]; historyState?: string | null; who?: string | null } = {},
  ): Promise<{ deleted: string[]; failed: { path: string; error: string }[] }> {
    const p = this.listed(id, "removed");
    const plan = this.planFor(p);
    noGitIn([plan.folder], "The project was not removed.");
    if (opts.deleteFiles) {
      if (plan.refused) throw new ModelError(`The files cannot be deleted: ${plan.refused} Remove the project from the hub without deleting its files.`);
      const shown = opts.expected?.map((x) => path.resolve(x));
      if (shown && !sameList(shown, plan.paths)) throw new RemovalChanged();
      if (shown && plan.history?.goes) {
        if (opts.historyState === undefined)
          throw new ModelError('The project\'s git history would be deleted too. Look at the list again, and send "historyState": the "state" of the history in it.');
        if (opts.historyState !== plan.history.state) throw new RemovalChanged();
      }
    }
    // Unlisted in one synchronous step, so no request can open the project again in between.
    writeHubFile(this.dir, { ...this.file, projects: this.file.projects.filter((x) => x !== p) });
    this.reload();
    const loaded = this.apps.get(id);
    this.apps.delete(id);
    this.syncKeys.delete(id);
    this.lookAgain(id);
    forgetFolder(this.dir, id);
    let takes = opts.deleteFiles === true;
    if (loaded) {
      await this.closeTesting(id, loaded);
      this.reload();
      takes &&= isDeepStrictEqual(this.planFor(p), plan) && !gitRunsIn(repositoryOf(plan.folder));
    }
    // From here to the delete nothing else runs.
    if (takes) for (const forget of [forgetOnApply, forgetMcp]) forget(plan.folder);
    if (takes) dropIndexOf(plan.folder); // what is being read for it now must not make its .dp/ again
    // Before it goes: its place on the disk is what was accepted, and another repository can come there.
    if (takes && plan.history?.goes) for (const forget of [forgetPrograms, forgetRemote]) forget(realLoose(path.join(plan.folder, ".git")));
    // The run log ended with its session, and `dp serve` looks only at listed projects when it stops: a prompt about a call goes now.
    if (!this.opts.readOnly) clearLeftCalls(() => [plan.folder]);
    const result = takes ? deletePaths(plan.paths) : { deleted: [], failed: opts.deleteFiles ? plan.paths.map((at) => ({ path: at, error: CHANGED_MEANWHILE })) : [] };
    const by = opts.who ?? "sign-in off";
    const files = opts.deleteFiles
      ? `deleted: ${result.deleted.join(", ") || "nothing"}${result.failed.length ? `; not deleted: ${result.failed.map((f) => `${f.path} (${f.error})`).join(", ")}` : ""}`
      : `files kept in ${plan.folder}`;
    logLine(`Removed project "${id}" from the hub ${this.dir} (by ${by}); ${files}`);
    return result;
  }

  /** The folders a new project can start from (HUB-01): none that `addProject` would refuse, and none of a listed project, its code or the catalog. */
  folders(): HubFoldersAnswer {
    this.reload();
    const taken = [...this.file.projects.map((p) => p.path), ...(this.file.catalog ? [this.file.catalog] : []), ...codeFoldersOfOthers(this.places(), "")];
    return hubFolders(this.dir, (p) => addProblem(this.dir, p), taken);
  }

  /** The main model of project `id` (not the catalog), as its routes read it: what "Start from a copy" copies. */
  sourceModel(id: string): CopySource {
    const p = this.listed(id, "copied");
    const { project, attachments } = this.load(id, path.resolve(this.dir, p.path)).ctx;
    project.reloadIfChanged();
    return { workspace: project.workspace, sidecar: project.sidecar, decisions: project.decisions, attachments };
  }

  /** The app that answers the requests for `id`, a project or the catalog. */
  async open(id: string): Promise<Hono> {
    const e = this.entries().find((x) => x.id === id);
    if (!e) throw new NotFound(`No project "${id}" in this hub.`);
    await this.letGo(id, e.root);
    return this.load(id, e.root).app;
  }

  // ------------------------------------------------------------------ the code folder of a project (HUB-04)

  private withCodeFolder(id: string): HubProject {
    if (id === CATALOG_ID) throw new ModelError("The shared catalog has no code folder.");
    return this.listed(id, "changed");
  }

  /** What the settings of project `id` show. `anywhere`: whoever asks may choose a folder outside the hub. */
  async settings(id: string, anywhere: boolean): Promise<HubProjectSettings> {
    const p = this.withCodeFolder(id);
    this.lookAgain(id); // a person who looks here wants to know how it is now
    const code = this.codeOf(id);
    const root = path.resolve(this.dir, p.path);
    const problem = code.kind === "off" ? code.problem : null;
    await this.letGo(id, root);
    let name = p.name ?? "";
    let plannedCode = 0;
    try {
      const { project, drafts } = this.load(id, root).ctx;
      name ||= project.workspace.name;
      plannedCode = drafts.ids().filter((d) => drafts.codePlan(d).files().size > 0).length;
    } catch {
      /* the model cannot be loaded: its card on the home page says so */
    }
    return {
      id,
      name: name || id,
      folder: p.path,
      codeRoot: p.codeRoot ?? null,
      codeFolder: shownFolder(this.dir, code.kind === "folder" ? code.real : code.kind === "own" ? root : path.resolve(this.dir, p.codeRoot ?? p.path)),
      problem: problem?.text ?? null,
      ...(problem?.toConfirm === undefined ? {} : { toConfirm: true as const }),
      sharedWith: code.kind === "folder" ? sharedWith(this.places(), id, code.real) : [],
      anywhere,
      plannedCode,
    };
  }

  /**
   * Give project `id` the code folder a person typed (null: its own folder), and record it on this computer when it is outside the hub.
   * Choosing the folder it already has is how a folder that `hub.json` names is confirmed here. `here`: they are at this computer.
   * `leadsTo`: the folder they were told that the path leads to (`LeadsTo`). `shared`: they know that other projects read it too;
   * `SharedCode` is thrown without. Every refusal comes before anything is written.
   */
  async setCodeFolder(id: string, typed: string | null, opts: { here: boolean; leadsTo?: string; shared?: boolean; who?: string | null }): Promise<void> {
    const p = this.withCodeFolder(id);
    const places = this.places();
    const choice = typed === null ? OWN_FOLDER : chooseCodeFolder(places, id, typed, opts.here, opts.leadsTo);
    this.askShared(places, id, choice, opts.shared);
    const root = path.resolve(this.dir, p.path);
    const was = this.codeOf(id);
    noGitIn([root, was.kind === "folder" ? was.real : null, choice.real], "The code folder was not changed.");
    const putBack = this.recordCode(id, choice);
    const by = `(by ${opts.who ?? "sign-in off"})`;
    if ((p.codeRoot ?? null) !== choice.codeRoot) {
      try {
        const { codeRoot: _was, ...rest } = p;
        const next: HubProject = choice.codeRoot === null ? rest : { ...rest, codeRoot: choice.codeRoot };
        writeHubFile(this.dir, { ...this.file, projects: this.file.projects.map((x) => (x.id === id ? next : x)) });
      } catch (e) {
        putBack();
        throw e;
      }
      logLine(`The code folder of project "${id}" in the hub ${this.dir} is now ${choice.real ?? "the project's own folder"} ${by}`);
    } else if (choice.outside) logLine(confirmedSaid(id, this.dir, choice, by));
    this.lookAgain(id);
    this.reload();
    await this.letGo(id, root);
  }

  private askShared(hub: HubPlaces, id: string, choice: CodeChoice, known: boolean | undefined): void {
    const names = choice.real === null || known ? [] : sharedWith(hub, id, choice.real);
    if (names.length) throw new SharedCode(names);
  }

  /** Record the chosen folder on this computer when it needs that, or forget what was recorded for the project. The answer puts it back. */
  private recordCode(id: string, choice: CodeChoice): () => void {
    let was: ConfirmedFolder | undefined;
    try {
      was = confirmedFolders(this.dir).get(id);
    } catch {
      /* a record that cannot be used: `confirmFolder` says so when it is needed */
    }
    if (choice.outside && choice.codeRoot !== null && choice.real !== null) confirmFolder(this.dir, id, { folder: choice.real, named: namedFolder(this.dir, choice.codeRoot) });
    else forgetFolder(this.dir, id);
    return () => {
      if (!was) return forgetFolder(this.dir, id);
      try {
        confirmFolder(this.dir, id, was);
      } catch (e) {
        logError(`Could not put the record of the code folder of "${id}" back: ${(e as Error).message}`);
      }
    };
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
   * `code`: the code folder the person typed (`setCodeFolder` has the rules). `ownHistory`: dp makes a git repository in the folder,
   * with no commit in it, and lists its ID as `"gitByDp"` (core/ownRepository.ts); not for the demo model, and not for a folder that has a
   * `.git` or is in a repository.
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
   * did is undone: the repository it made goes and `.gitignore` is as it was, the record of the code folder is put back, each kept
   * file gets its bytes back (or is removed when it did not exist), and what `initProject` made here is removed: the first folder on the way to the project folder that did not exist before (all of it is new), or, in a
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
      ownHistory?: boolean;
      code?: { typed: string; here: boolean; leadsTo?: string; shared?: boolean; who?: string | null };
    } = {},
  ): void {
    this.reload();
    if (template === "copy" && !opts.copyFrom) throw new ModelError("A copy needs the project to copy from.");
    if (!isProjectId(id)) throw new ModelError("A project ID uses lower-case letters, digits and dashes, and starts with a letter or digit.");
    if (id === CATALOG_ID || this.file.projects.some((p) => p.id === id)) throw new ModelError(`There is already a project "${id}".`);
    const rel = folder?.trim() || id;
    // From the browser: a new folder inside the hub only (hub.json itself may list folders elsewhere).
    const places = this.places();
    const why = addProblem(this.dir, rel) ?? takenAsCode(places, path.resolve(this.dir, rel));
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
    const then: HubPlaces = { ...places, file: next };
    const code = opts.code ? chooseCodeFolder(then, id, opts.code.typed, opts.code.here, opts.code.leadsTo) : OWN_FOLDER;
    if (code.codeRoot !== null) entry.codeRoot = code.codeRoot;
    if (opts.ownHistory && template === "demo") throw new ModelError("The demo bank is a sample, so there is no choice of history for it.");
    const noHistory = opts.ownHistory ? ownRepositoryProblem(root) : null;
    if (noHistory) throw new ModelError(noHistory);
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
    this.askShared(then, id, code, opts.code?.shared);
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
          // The copy is named for the new project, not after its source, and starts with no finding acknowledged (as every copy, MOD-19),
          // with no contract checked (nobody looked at one for this project) and with nobody named on its ratings, whose stars it keeps (MOD-14).
          const model = { ...structuredClone(from.workspace), name: name.trim() || id };
          withoutProperties(model, [ACKS_KEY, CONTRACT_SEEN_KEY]);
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
    const putBack = [keepFiles([...(opts.keepFiles ?? []), ...(fs.existsSync(usersFile) ? [usersFile] : [])])];
    try {
      if (opts.ownHistory) {
        const repository = makeOwnRepository(root);
        putBack.push(() => repository.takeBack());
        entry.gitByDp = repository.id;
      }
      putBack.push(this.recordCode(id, code));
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
      for (const back of putBack.reverse()) {
        try {
          back();
        } catch (u) {
          logError(`Could not take everything back after a failed new project: ${(u as Error).message}`);
        }
      }
      removePaths(made);
      throw e;
    }
    if (code.outside) logLine(confirmedSaid(id, this.dir, code, `(by ${opts.code?.who ?? "sign-in off"})`));
    this.reload();
    if (!brings?.also?.includes(COMMITS_ON_APPLY)) return;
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

/** The line for every time that a person confirms a code folder outside the hub on this computer. */
const confirmedSaid = (id: string, hubDir: string, choice: CodeChoice, by: string): string =>
  `The folder ${choice.real} was confirmed on this computer as the code folder of project "${id}" in the hub ${hubDir} ${by}`;

/** Why `removeProject` deleted no file of a project that is not listed any more. */
const CHANGED_MEANWHILE = "something changed here while the project was being removed from the hub, so nothing was deleted";

/** Refuse (409) while dp runs git in a repository that holds one of these folders. `not`: what was not done then. */
function noGitIn(folders: readonly (string | null)[], not: string): void {
  if (folders.some((dir) => dir !== null && gitRunsIn(repositoryOf(dir)))) throw new HttpError(409, `dP is running git in this repository at the moment. ${not} Try again when that has ended.`);
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** What a new project can start with (`template` of `POST /api/hub/projects`; left out: empty). */
const TEMPLATES = ["empty", "demo", "copy"] as const;

/** The key of the route that passes a request on to its project. */
const PASSED_ON = "ALL /api/*";

/** The hub's app: sign-in, hub routes and the UI here; project routes passed on by `X-DP-Project`. `opts.requestLog`: this
 *  app writes the lines of the requests it answers itself, and each project's app those of the requests passed on to it. */
export function createHubApp(dir: string, given: ServerOptions = {}): { app: Hono; hub: Hub } {
  const opts = agentOptions(given);
  const hubDir = path.resolve(dir);
  const readOnly = opts.readOnly ?? false;
  const auth = authFor(hubDir, { usersFile: opts.usersFile, readOnly, codeRoot: hubDir, now: opts.now, limits: opts.authLimits }, opts.agent);
  const hub = new Hub(hubDir, opts, auth);
  // BMO's `allowedRoles` of before Wave 26 becomes `bmo.run` in the projects' roles, once (not on a read-only server).
  if (keepsHouse(opts))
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
  // The last middleware before the routes: what the hub answers itself and does not filter (readFilters.ts) is refused to a person who has a
  // rule in any project they may open. What it passes on to a project is decided there. An agent gets none of the hub's own.
  app.use("/api/*", async function hubReadGuard(c, next) {
    const key = answeringRoute(c);
    const closed = key === PASSED_ON ? null : auth.closedRoute(null, "main");
    if (closed !== null) return c.json({ detail: closed }, 403);
    if (key !== null && needsWhole(key) && ruleAnywhere(hubCtx, c)) return c.json({ detail: NEEDS_WHOLE }, 403);
    await next();
  });
  auth.register(app);

  const hubCtx: HubCtx = {
    mode: "hub",
    name: () => hub.name,
    dir: hubDir,
    auth,
    readOnly,
    localAdmin: opts.localAdmin ?? false,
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
  registerHelpSearch(app); // the help search and what is new need no project: they work on the hub pages too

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
    if (b.ownHistory !== undefined && typeof b.ownHistory !== "boolean") throw new HttpError(422, '"ownHistory" must be true or false.');
    const code = codeFolderAsked(b);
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
        ownHistory: b.ownHistory === true,
        code: code.typed === null ? undefined : { ...code, typed: code.typed, here: atThisComputer(opts.localAdmin, c), who: whoOf(hubCtx, c).user?.name ?? null },
      });
    } catch (e) {
      // The page asks the person and sends the request again with `adopt`.
      if (e instanceof ExistingModel) return c.json({ detail: e.message, existing: true, folder: e.folder, workspaceName: e.workspaceName } satisfies ExistingModelAnswer, 409);
      // ... and again with `brought`, once the person has seen what the folder's own settings change.
      if (e instanceof BroughtSettings) return c.json({ detail: e.message, brought: true, folder: e.folder, ...e.what } satisfies BroughtSettingsAnswer, 409);
      return codeFolderRefused(c, e);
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
  const shown = (p: string): string => nameInside(hubDir, p) ?? p;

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
      codeInside: plan.codeInside === null ? null : shownFolder(hubDir, plan.codeInside),
      repositoryInside: plan.repositoryInside && { folder: shown(plan.repositoryInside.folder), found: plan.repositoryInside.found },
      onlyPeopleIAdd: e.onlyPeopleIAdd === true,
      paths: plan.paths.map(shown),
      refused: plan.refused,
      history: plan.history,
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
    // The state of a history that goes with the files is asked for in the same way (`removeProject`).
    if (b.historyState !== undefined && b.historyState !== null && typeof b.historyState !== "string")
      throw new HttpError(422, '"historyState" must be the "state" of the history that the removal preview gave, or null.');
    const expected = Array.isArray(b.paths) ? (b.paths as string[]).map((p) => path.resolve(hubDir, p)) : undefined;
    try {
      const done = await hub.removeProject(id, { deleteFiles: b.deleteFiles === true, expected, historyState: b.historyState, who: whoOf(hubCtx, c).user?.name ?? null });
      return c.json({ removed: id, deleted: done.deleted.map(shown), failed: done.failed.map((f) => ({ path: shown(f.path), error: f.error })) } satisfies ProjectRemovalAnswer);
    } catch (e) {
      if (e instanceof RemovalChanged) throw new HttpError(409, e.message);
      throw e;
    }
  });

  registerHubSettings(app, hubCtx, hub, opts.localAdmin ?? false);

  registerHubReference(app, hubCtx, new ReferenceStore(hubReferencePath(hubDir), "hub", { readOnly }), () => hub.referenceOff());

  // Everything else under /api/ belongs to one project.
  app.all("/api/*", async (c) => {
    const id = c.req.header("x-dp-project")?.trim();
    if (!id) throw new HttpError(422, "This server serves several projects: say which one with the X-DP-Project header.");
    const target = await hub.open(id).catch((e: unknown) => {
      // No app of the project looked the person's role up, and what is wrong in its files is told by that role (`onError`).
      const at = hub.entries().find((x) => x.id === id);
      if (e instanceof UnreadableFile && at) {
        const refused = auth.refusedThere(c, id, at.root);
        if (refused) throw new HttpError(403, refused);
        c.set("dpWho", whoIn(hubCtx, c, at));
      }
      throw e;
    });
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

  if (!opts.agent) registerUi(app); // an agent asks for data, never for the page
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
  const { projects: listed, catalog } = readHubFile(src);
  const fresh = new Set(listed.filter((p) => !present(path.resolve(dir, p.path))).map((p) => p.id));
  for (const root of [...listed.map((p) => p.path), ...(catalog ? [catalog] : [])].map((p) => path.resolve(dir, p))) {
    if (fs.existsSync(path.join(root, ARCH_DIR, WORKSPACE_FILE))) continue;
    // A new project, as `initProject` makes one: what was accepted for an earlier one in this folder was accepted for that one.
    fs.mkdirSync(root, { recursive: true });
    forgetOnApply(root);
    forgetMcp(root);
  }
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

/** The code folder as `Project` takes it: held to the real path that was checked. `said`: a problem in the words of who will read them. Null: the project's own folder. */
const codePlace = (code: CodeAnswer, said: (p: CodeProblem) => string): CodePlace | null =>
  code.kind === "own" ? null : code.kind === "folder" ? { codeRoot: code.real, codeReal: code.real } : { codeRoot: null, codeOff: said(code.problem) };
/** For a command at this computer. */
export const codeGiven = (code: CodeAnswer): CodePlace | null => codePlace(code, problemSaid);
/** For a server, which other people can use too. */
export const codeServed = (code: CodeAnswer): CodePlace | null => codePlace(code, (p) => p.plain);

/** `dp serve <hub> --hub --accept-code-folders`: confirm the code folders that `hub.json` names now. */
export const acceptHubCode = (dir: string, usersFile = usersPath(dir)): ReturnType<typeof acceptCodeFolders> => acceptCodeFolders({ dir: path.resolve(dir), usersFile, file: readHubFile(dir) });

/** The first answer of `ask` for the folders above the project in `root`, the nearest first; null: none has one. `real`: the project's real folder. */
function fromHubAbove<T>(root: string, ask: (dir: string, real: string) => T | null): T | null {
  const real = realLoose(root);
  for (let at = path.dirname(real); ; at = path.dirname(at)) {
    const found = ask(at, real);
    if (found !== null || at === path.dirname(at)) return found;
  }
}

/** The nearest hub above it that lists the project in `root`, and the ID it has there, or null. A `hub.json` that dp cannot read names no project. */
const listedAbove = (root: string): { dir: string; id: string } | null =>
  fromHubAbove(root, (dir, real) => {
    if (!present(path.join(dir, HUB_FILE))) return null;
    try {
      const id = servedProjects(dir).find((p) => realLoose(p.root) === real)?.id;
      return id ? { dir, id } : null;
    } catch (e) {
      if (!(e instanceof HubError)) throw e;
      return null;
    }
  });

export const idInHub = (root: string): string | null => listedAbove(root)?.id ?? null;
/** For a command on one project: why no box is expected to have a line, when the project in `root` is the shared catalog of a hub above it. */
export const noLinesIn = (root: string): string | undefined => (idInHub(root) === CATALOG_ID ? CATALOG_NO_LINES : undefined);
/** The folder of that hub, which has the saved credentials of its projects. */
export const hubFolderOf = (root: string): string | null => listedAbove(root)?.dir ?? null;

/** What a hub above a project says of its code folder. `note`: what to tell the person at the computer about it, as a sentence. */
export interface ListedCode {
  code: CodeAnswer;
  note: string | null;
}

/** What the `hub.json` in `dir` says of the project whose real folder is `real`; null: there is none, or it does not list the project. */
function codeListedIn(dir: string, real: string): ListedCode | null {
  const file = path.join(dir, HUB_FILE);
  let raw: unknown;
  try {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return null;
  } catch {
    return null;
  }
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (e) {
    return { code: { kind: "own" }, note: `dP cannot read ${file}, so it does not know whether that names another code folder for this project: ${(e as Error).message}` };
  }
  const ci = caseInsensitiveDisk(dir);
  const mine =
    isObj(raw) && Array.isArray(raw.projects) ? raw.projects.find((p) => isObj(p) && typeof p.path === "string" && fold(realLoose(path.resolve(dir, p.path)), ci) === fold(real, ci)) : undefined;
  if (!isObj(mine)) return null;
  if (mine.codeRoot === undefined) return { code: { kind: "own" }, note: null };
  let code: CodeAnswer;
  try {
    code = codeAnswer({ dir, usersFile: usersPath(dir), file: checkHub(dir, raw) }, String(mine.id));
  } catch (e) {
    if (!(e instanceof HubError)) throw e;
    code = { kind: "off", problem: { text: e.message, plain: CODE_OFF_FOR_OTHERS } };
  }
  // Which folder is read, and why that one: nothing else on the command line says so.
  return { code, note: code.kind === "off" ? `No code: ${problemSaid(code.problem)}` : code.kind === "folder" ? `Code: ${code.real}, as ${file} says.` : null };
}

/**
 * The code folder of the project in `root` for a command on that project alone: the one that the nearest hub above it names, under the
 * rules of the hub, else its own folder. A folder that the hub names is said (`note`); one that dp cannot use too, and it is never
 * replaced by another one. A project outside its hub's folder does not find that hub.
 */
export function codeFromHub(root: string): ListedCode {
  let unread: ListedCode | null = null;
  const listed = fromHubAbove(root, (dir, real) => {
    const found = codeListedIn(dir, real);
    if (!found?.note || found.code.kind !== "own") return found;
    unread ??= found; // a hub.json that cannot be read: another one further up may still list the project
    return null;
  });
  return listed ?? unread ?? { code: { kind: "own" }, note: null };
}

/** `dp check --hub`: every project and the catalog, each message prefixed with the project. A code folder that cannot be used is a warning of its project. */
export function checkHubFolder(dir: string, opts: CheckOptions = {}): HubCheckResult {
  const file = readHubFile(dir);
  const hub = lookOnce({ dir: path.resolve(dir), usersFile: usersPath(dir), file });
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
      const project = new Project(root, codeGiven(codeAnswer(hub, id)));
      const r = checkProject(project, { ...opts, saysNoCode: true, keyCode: projectCodeGate(project), noLinesExpected: id === CATALOG_ID ? CATALOG_NO_LINES : undefined });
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

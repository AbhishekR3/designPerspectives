/**
 * A hub of projects (HUB-04): `dp serve --hub DIR` serves several project folders from one server.
 *
 *   DIR/hub.json            {"version": 1, "name": "...", "catalog": "catalog", "projects": [{"id", "path", "name"?}]}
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
 */

import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { caseInsensitiveDisk, isHidden, isObj, realLoose, stableJson } from "../core/util.js";
import { inPrivateFolder } from "../core/codeFiles.js";
import { ModelError } from "../core/modelEdits.js";
import { isProjectId, onlyPeopleIAdd, UsersError, type OnlyPeopleIAdd } from "../core/users.js";
import { projectScopes, rolesFor } from "../core/roles.js";
import { syncCopies } from "../core/catalog.js";
import { CredentialStore } from "../core/credentials.js";
import { checkProject, type CheckResult } from "../core/cliReports.js";
import type { CatalogUpdate, ExistingModelAnswer, NewProjectAnswer } from "../shared/types.js";
import { atomicWrite, DEMO_DIR, initProject, NotFound, Project } from "../core/project.js";
import { readDemoHistory, writeDemoHistory } from "../demo/demoHistory.js";
import { Auth } from "./auth.js";
import { buildApp, onError } from "./app.js";
import type { AppOptions, Ctx } from "./routeContext.js";
import { installProtection } from "./requestProtection.js";
import { registerHubBmo } from "./routes/bmo.js";
import { migrateAllowedRoles } from "../assistant/settings.js";
import { needAdmin, registerCredentials, registerHub, whoOf, type HubCtx, type HubEntry } from "./routes/hub.js";
import { registerPeople } from "./routes/people.js";
import { registerUi } from "./routes/ui.js";
import { HttpError, objBody, sealAtStart } from "./routeContext.js";

export const HUB_FILE = "hub.json";
export const CATALOG_ID = "catalog";

export class HubError extends Error {}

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

export interface HubFile {
  version: 1;
  name: string;
  /** Folder of the shared catalog, relative to the hub (null: no catalog). */
  catalog: string | null;
  projects: { id: string; path: string; name?: string }[];
}

/** Comparison of resolved folders: `fold` (a disk that ignores letter case) compares ignoring case. */
const fold = (p: string, ci: boolean) => (ci ? p.toLowerCase() : p);
const inside = (parent: string, child: string, ci = false) => {
  const rel = path.relative(fold(parent, ci), fold(child, ci));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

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
  if (!inside(hub, real, ci) && strict) return "leads outside the hub folder (through a link)";
  if (isHidden(belowCommon(hub, real, ci))) return "leads into a hidden folder (through a link)";
  if (inPrivateFolder(real)) return "leads into a .dp or .git folder";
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
 *  `hub.json`), or the folder itself as a single project (ID null). For the guard of `dp users` and BMO's settings. */
export function servedProjects(dir: string): { id: string | null; root: string }[] {
  const root = path.resolve(dir);
  if (!fs.existsSync(path.join(root, HUB_FILE))) return [{ id: null, root }];
  const f = readHubFile(root);
  return [...f.projects.map((p) => ({ id: p.id, root: path.resolve(root, p.path) })), ...(f.catalog ? [{ id: CATALOG_ID, root: path.resolve(root, f.catalog) }] : [])];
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
    ids.add(p.id);
    out.projects.push({ id: p.id, path: p.path, ...(typeof p.name === "string" && p.name.trim() ? { name: p.name.trim() } : {}) });
  }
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

export function writeHubFile(dir: string, hub: HubFile): void {
  atomicWrite(path.join(dir, HUB_FILE), stableJson({ version: 1, name: hub.name, catalog: hub.catalog, projects: hub.projects }));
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
  const projects = [{ id: DEMO_PROJECT_ID, path: DEMO_PROJECT_ID, name: DEMO_PROJECT_NAME }];
  writeHubFile(dir, { version: 1, name: opts.name || path.basename(path.resolve(dir)), catalog: CATALOG_ID, projects });
  const demoRoot = path.join(dir, DEMO_PROJECT_ID);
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
    private readonly opts: AppOptions,
    readonly auth: Auth,
  ) {
    this.dir = path.resolve(dir);
    this.credentials = new CredentialStore(this.dir, { keys: opts.keys, readOnly: opts.readOnly ?? false });
    if (!opts.readOnly) sealAtStart(this.credentials);
    this.reload();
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
      console.error(`Keeping the previous hub.json: ${(e as Error).message}`);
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
      return { id: p.id, name: p.name ?? "", path: p.path, root, catalog: false, ctx: () => this.load(p.id, root).ctx };
    });
    if (this.file.catalog) {
      const root = path.resolve(this.dir, this.file.catalog);
      list.push({ id: CATALOG_ID, name: "Shared catalog", path: this.file.catalog, root, catalog: true, ctx: () => this.load(CATALOG_ID, root).ctx });
    }
    return list;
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
      // Each project has its own testing session (its own `.dp/testing.json`). The catalog describes shared parts, not a running system.
      testingOff: id === CATALOG_ID ? "The shared catalog has no running system to test. Open a project." : null,
      usersFile: null,
      auth: this.auth,
      hub: true,
      catalog,
      projectId: id,
      credentials: this.credentials,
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
          console.error(`Could not update the catalog copies in ${p.id}: ${(e as Error).message}`);
        }
      }
      this.syncKeys.set(p.id, `${cat.revision}|${project.revision}`);
    }
    if (run.size) {
      this.updates.unshift(...run.values());
      this.updates.splice(50);
    }
  }

  app(id: string): Hono {
    const e = this.entries().find((x) => x.id === id);
    if (!e) throw new NotFound(`No project "${id}" in this hub.`);
    const root = e.catalog ? path.resolve(this.dir, this.file.catalog!) : path.resolve(this.dir, e.path);
    return this.load(id, root).app;
  }

  /**
   * Add a project folder (a new empty or demo model) and list it in hub.json. A folder that already holds a model is
   * only taken as the project with `adopt` (the model there is kept as it is; the template is not used); without it
   * `ExistingModel` is thrown, so a person is asked first. `beforeListing`: run once the folder holds the model and before
   * the project is listed in hub.json (so before anyone can open it): "only people I add" writes the users file there, and
   * when it throws the project is not listed.
   */
  addProject(id: string, name: string, folder: string | null, template: "empty" | "demo", adopt = false, beforeListing?: (root: string) => void): void {
    this.reload();
    if (!isProjectId(id)) throw new ModelError("A project ID uses lower-case letters, digits and dashes, and starts with a letter or digit.");
    if (id === CATALOG_ID || this.file.projects.some((p) => p.id === id)) throw new ModelError(`There is already a project "${id}".`);
    const rel = folder?.trim() || id;
    // From the browser: a new folder inside the hub only (hub.json itself may list folders elsewhere).
    const why = folderProblem(this.dir, rel, true);
    if (why) throw new ModelError(`The project folder "${rel}" ${why}.`);
    const next: HubFile = { ...this.file, projects: [...this.file.projects, { id, path: rel, ...(name.trim() ? { name: name.trim() } : {}) }] };
    // Check the new layout before touching the disk.
    try {
      checkHub(this.dir, next);
    } catch (e) {
      if (e instanceof HubError) throw new ModelError(e.message);
      throw e;
    }
    const root = path.resolve(this.dir, rel);
    const wsFile = path.join(root, "architecture", "workspace.json");
    if (!fs.existsSync(wsFile)) initProject(root, { demo: template === "demo", name: name.trim() || id });
    else if (!adopt) {
      let found = "";
      try {
        const n = (JSON.parse(fs.readFileSync(wsFile, "utf-8")) as { name?: unknown }).name;
        if (typeof n === "string") found = n;
      } catch {
        /* an unreadable model is still a model in the way */
      }
      throw new ExistingModel(rel, found);
    }
    beforeListing?.(root);
    writeHubFile(this.dir, next);
    this.reload();
  }
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/** The hub's app: sign-in, hub routes and the UI here; project routes passed on by `X-DP-Project`. */
export function createHubApp(dir: string, opts: AppOptions = {}): { app: Hono; hub: Hub } {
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
  installProtection(app, { allowedHosts: opts.allowedHosts });
  app.use("/api/*", auth.authenticate);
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
    get catalogId() {
      return hub.catalogId;
    },
  };
  registerHub(app, hubCtx);
  registerCredentials(app, hubCtx, hub.credentials, opts.fetch ?? ((url, init) => fetch(url, init)));
  registerHubBmo(app, hubCtx, hub.credentials, !!opts.bmoBackend);
  // The accounts are the hub's (one users file for every project): answered here, before requests go to a project.
  registerPeople(app, hubCtx);

  app.post("/api/hub/projects", async (c) => {
    needAdmin(hubCtx, c);
    const b = await objBody(c);
    const id = typeof b.id === "string" ? b.id.trim() : "";
    const template = b.template === "demo" ? "demo" : "empty";
    if (b.onlyPeopleIAdd !== undefined && typeof b.onlyPeopleIAdd !== "boolean") throw new HttpError(422, '"onlyPeopleIAdd" must be true or false.');
    // "Only people I add" (SEC-05): refused with sign-in off, where there are no people to keep out (the option would
    // promise a privacy it cannot give: turning sign-in on later gives everyone their role everywhere).
    const creator = b.onlyPeopleIAdd === true ? whoOf(hubCtx, c).user?.name : null;
    if (b.onlyPeopleIAdd === true && (!auth.loginRequired || !creator)) throw new HttpError(422, ONLY_PEOPLE_I_ADD_OFF);
    const done: { only: OnlyPeopleIAdd | null } = { only: null };
    // Everyone else gets no access before the project is listed, so nobody else can open it even for a moment.
    const restrict = creator
      ? (root: string) => {
          const scopes = [...projectScopes(hub.entries().map((e) => ({ id: e.id, root: e.root }))), { id, roles: rolesFor(root) }];
          try {
            done.only = onlyPeopleIAdd(auth.file, id, creator, scopes);
          } catch (e) {
            if (e instanceof UsersError) throw new HttpError(422, e.message);
            throw e;
          }
        }
      : undefined;
    try {
      hub.addProject(id, typeof b.name === "string" ? b.name : "", typeof b.path === "string" ? b.path : null, template, b.adopt === true, restrict);
    } catch (e) {
      // The page asks the person and sends the request again with `adopt`.
      if (e instanceof ExistingModel) return c.json({ detail: e.message, existing: true, folder: e.folder, workspaceName: e.workspaceName } satisfies ExistingModelAnswer, 409);
      throw e;
    }
    const o = done.only;
    return c.json({ id, onlyPeopleIAdd: o ? { role: o.role.id, roleName: o.role.name, noAccess: o.noAccess } : null } satisfies NewProjectAnswer);
  });

  // Everything else under /api/ belongs to one project.
  app.all("/api/*", async (c) => {
    const id = c.req.header("x-dp-project")?.trim();
    if (!id) throw new HttpError(422, "This server serves several projects: say which one with the X-DP-Project header.");
    const target = hub.app(id);
    const req = c.req.raw;
    const body = SAFE.has(req.method) ? undefined : await c.req.text();
    // A project works on a model with the catalog's latest shared fields; a catalog change reaches every project.
    // Only for a person who may open the project (the same check its app makes first, `projectAccess`): a person with no
    // access there never causes a write in it (HUB-07).
    const entry = hub.entries().find((e) => e.id === id)!;
    if (id !== CATALOG_ID && auth.canSee(c.get("dpWho")?.user?.name, id, entry.root)) hub.syncCatalog([id]);
    const res = await target.fetch(new Request(req.url, { method: req.method, headers: req.headers, body }), c.env);
    if (id === CATALOG_ID && !SAFE.has(req.method)) hub.syncCatalog();
    return res;
  });

  registerUi(app);
  return { app, hub };
}

/** The demo hub (`demo/hub/`): copied into a new hub folder, never over existing files. */
export function copyDemoHub(dir: string): void {
  const src = path.join(DEMO_DIR, "hub");
  if (!fs.existsSync(path.join(src, HUB_FILE))) throw new HubError("This installation has no demo hub.");
  fs.cpSync(src, dir, { recursive: true, force: false, errorOnExist: false });
}

/** `dp check --hub`: every project and the catalog, each message prefixed with the project. */
export function checkHubFolder(dir: string): CheckResult {
  const file = readHubFile(dir);
  const errors: string[] = [];
  const warnings: string[] = [];
  const roots = [...file.projects.map((p) => [p.id, path.resolve(dir, p.path)] as const), ...(file.catalog ? [[CATALOG_ID, path.resolve(dir, file.catalog)] as const] : [])];
  for (const [id, root] of roots) {
    try {
      const r = checkProject(new Project(root));
      errors.push(...r.errors.map((e) => `[${id}] ${e}`));
      warnings.push(...r.warnings.map((w) => `[${id}] ${w}`));
    } catch (e) {
      errors.push(`[${id}] The model cannot be loaded: ${(e as Error).message}`);
    }
  }
  return { errors, warnings };
}

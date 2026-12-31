/** Hub-level routes (HUB-03, HUB-04): what the server serves and the home page summary, plus the integration
 *  credentials (SEC-06). The same routes answer for a single project (`dp serve PATH`) and for a hub (`dp serve --hub DIR`). */

import path from "node:path";
import type { Context, Hono } from "hono";
import { confirmationFor, readBackup, RestoreNeedsConfirm, restoreBackup, restorePlan, writeBackup } from "../../core/credentialBackup.js";
import type { CredentialStore } from "../../core/credentials.js";
import { testCredential } from "../../assistant/connectionTest.js";
import { directFetchOf } from "../../assistant/providerBackend.js";
import { checkSettingsText, readSettingsText, writeSettingsText } from "../../assistant/settings.js";
import { CODE_OFF_FOR_OTHERS, problemSaid, type CodeProblem } from "../../core/codeFolder.js";
import { ModelError } from "../../core/modelEdits.js";
import type { Fetch } from "../../core/util.js";
import { catalogEntries, sharedUsage, type UsageProject } from "../../core/catalog.js";
import { indexOrNull } from "../../core/designReview.js";
import { homeDiagrams, homeSummary, type HomeProject } from "../../core/homeSummary.js";
import { allHiddenOf, hiddenOf, history, noCommitYet, uncommitted, type HiddenOf } from "../../core/history.js";
import type { GitModels } from "../../core/git.js";
import { projectNotices } from "../../core/notices.js";
import { CANNOT_FILTER, NEEDS_WHOLE } from "../../shared/hidingWords.js";
import { ARCH_DIR, version, type Project } from "../../core/project.js";
import { usedRoles } from "../../core/roles.js";
import type { HideRule } from "../../core/visibility.js";
import { sightOf, type Sight } from "../../core/visibleModel.js";
import type { Workspace } from "../../core/workspace.js";
import type {
  CredentialBackupAnswer,
  CredentialRestoreAnswer,
  CredentialTestAnswer,
  CatalogUpdate,
  HistoryList,
  HomeDiagrams,
  HomeNotices,
  HomeSummary,
  HubFoldersAnswer,
  HubInfo,
  AttentionItem,
  SharedUsage,
} from "../../shared/types.js";
import { actingAs, decide, heldHub, ROLES_BROKEN, ruleOf, signedOutWho, type Who } from "../auth.js";
import type { Auth } from "../auth.js";
import type { Ctx } from "../routeContext.js";
import { HttpError, objBody } from "../routeContext.js";
import { contractCode } from "./contracts.js";
import { noticeQuery, noticeStores, signedOutNames } from "./notices.js";

/** One project of the hub; `ctx()` builds it on first use and throws when its model cannot be loaded. */
export interface HubEntry {
  id: string;
  name: string;
  path: string;
  /** The project folder (absolute): its role definitions decide who may open it. */
  root: string;
  catalog: boolean;
  /** Made with "Only people I add" (hub.json): people without a role of their own there have no access. */
  onlyPeopleIAdd?: boolean;
  ctx(): Ctx;
  /** Hub: why the project has no code (core/codeFolder.ts), or null. */
  codeProblem?(): CodeProblem | null;
}

export interface HubCtx {
  mode: "single" | "hub";
  name(): string;
  /** The hub folder, or the single project's folder. */
  dir: string;
  auth: Auth;
  readOnly: boolean;
  /** AppOptions.localAdmin: this server answers the computer it runs on alone. */
  localAdmin: boolean;
  entries(): HubEntry[];
  catalogId: string | null;
  /** Hub: copy catalog changes into these projects first (HUB-07): only those the person may open. */
  sync?(projects: readonly string[]): void;
  /** Hub: catalog changes copied into projects, newest first. */
  updates?(): CatalogUpdate[];
  /** Hub: the folders in it a new project can start from (HUB-01). It reads the disk: only after `needAdmin`. */
  folders?(): HubFoldersAnswer;
  /** The server's clock in milliseconds (AppOptions.now, else Date.now). */
  now(): number;
}

/** The projects the request's user may see (SEC-05): those they may open (not "none", a role the project defines, with `open`). */
export function visibleEntries(hub: HubCtx, c: Context): HubEntry[] {
  if (hub.mode !== "hub") return hub.entries();
  const name = whoOf(hub, c).user?.name;
  return hub.entries().filter((e) => hub.auth.canSee(name, e.id, e.root));
}

/** Bring the catalog's shared fields into the projects the person may open, and only those (HUB-07). */
const syncVisible = (hub: HubCtx, visible: HubEntry[]): void => hub.sync?.(visible.map((e) => e.id));

/**
 * What someone (null: sign-in is off) cannot see of a project they may open, or of the catalog; null: they see everything. Someone who may
 * not open the catalog itself gets its definitions whole, as everybody does whose projects use them. "unknown": its roles cannot be read,
 * so nobody can tell who has a rule there.
 */
function ruleAt(hub: Pick<HubCtx, "auth" | "mode">, name: string | null | undefined, e: HubEntry): HideRule | "unknown" | null {
  const known = hub.auth.roleAndRule(name, placeOf(hub, e).id, e.root);
  return known ? known.rule : name && usedRoles(e.root).problem !== null ? "unknown" : null;
}

/** The catalog's main model as the person named `name` sees it (null: sign-in is off). Null without a catalog; throws when it cannot be loaded, or nobody can tell what they may see. */
export function catalogSeen(hub: Pick<HubCtx, "auth" | "mode" | "entries">, name: string | null | undefined): Workspace | null {
  const e = hub.entries().find((x) => x.catalog);
  if (!e) return null;
  const { project } = e.ctx();
  const rule = ruleAt(hub, name, e);
  if (rule === "unknown") throw new HttpError(403, ROLES_BROKEN);
  return (rule ? sightOf(project, rule).see(project) : project).workspace;
}

/** What the shared usage is worked out from: every loadable project's main model that the user may open, and the catalog's definitions either way, each as they see it. */
interface UsageModels {
  projects: UsageProject[];
  catalog: Workspace | null;
  /** For each of them where their role has a rule: the elements they see there, none when that cannot be told. */
  parts: Map<string, ReadonlySet<string>>;
  /** Their role has a rule in one of them. Roles that cannot be read are no word on this person. */
  ruled: boolean;
}

function usageModels(hub: HubCtx, c: Context, visible: HubEntry[]): UsageModels {
  const out: UsageModels = { projects: [], catalog: null, parts: new Map(), ruled: false };
  const name = whoOf(hub, c).user?.name;
  const open = new Set(visible.map((e) => e.id));
  for (const e of hub.entries()) {
    if (!e.catalog && !open.has(e.id)) continue;
    const rule = ruleAt(hub, name, e);
    if (rule) out.parts.set(e.id, new Set());
    if (rule === "unknown") continue;
    if (rule) out.ruled = true;
    try {
      const p = e.ctx().project;
      p.reloadIfChanged();
      const ws = (rule ? sightOf(p, rule).see(p) : p).workspace;
      if (rule) out.parts.set(e.id, new Set(indexOrNull(ws)?.elements.keys()));
      if (e.catalog) out.catalog = ws;
      else out.projects.push({ id: e.id, ws });
    } catch {
      /* a project that cannot load is reported on its card */
    }
  }
  return out;
}

const usageOf = (hub: HubCtx, { projects, catalog, parts, ruled }: UsageModels): SharedUsage => ({
  ...sharedUsage(projects, catalog, parts.has(hub.catalogId ?? "")),
  ...(ruled ? { partial: true as const } : {}),
});

/** The newest catalog changes that reached a project the person may open, without the entries and the copies they do not see. */
function updatesSeen(hub: HubCtx, visible: HubEntry[], { parts }: UsageModels): CatalogUpdate[] {
  const open = new Set(visible.map((e) => e.id));
  const sees = (project: string, id: string): boolean => parts.get(project)?.has(id) ?? true;
  return (hub.updates?.() ?? [])
    .filter((u) => sees(hub.catalogId ?? "", u.catalogId))
    .map((u) => ({ ...u, projects: u.projects.filter((p) => open.has(p.project) && sees(p.project, p.elementId)) }))
    .filter((u) => u.projects.length)
    .slice(0, 10);
}

/** What the person cannot see in each project where their role has a rule: a commit can be of several projects of a hub. */
function hiddenParts(hub: HubCtx, c: Context, visible: HubEntry[]): HiddenOf[] {
  return visible.flatMap((e): HiddenOf[] => {
    const who = whoIn(hub, c, placeOf(hub, e));
    if (ruleOf(who) === null) return [];
    try {
      const x = e.ctx();
      const sight = x.sightFor(who);
      return sight ? [hiddenOf(x.project, x.gitModels, sight)] : [];
    } catch {
      return [allHiddenOf(path.join(e.root, ARCH_DIR))]; // it cannot be loaded
    }
  });
}

/** "Needs attention" items and the home page's numbers from the shared usage. */
export function usageAttention(u: SharedUsage): { attention: AttentionItem[]; shared: HomeSummary["shared"] } {
  const attention: AttentionItem[] = [];
  for (const m of u.missing)
    attention.push({
      kind: "catalog-missing",
      severity: "error",
      project: m.project,
      text: `"${m.name}" is a copy of the catalog element "${m.catalogId}", which no longer exists`,
      target: { type: "element", id: m.elementId },
    });
  for (const d of u.drift)
    attention.push({
      kind: "catalog-drift",
      severity: "warn",
      project: d.project,
      text: `"${d.name}" differs from the shared catalog (${d.fields.join(", ")}): update it from the catalog`,
      target: { type: "element", id: d.elementId },
    });
  for (const a of u.assets.filter((x) => x.flags.includes("several-writers"))) {
    const writes = a.access.filter((x) => x.mode === "write");
    const who = [...new Set(writes.map((x) => x.project))];
    // Each project's letters that change the data (C, U, D, on any of its lines), and "an old write" for a write whose letters were never chosen.
    const how = (project: string): string => {
      const mine = writes.filter((x) => x.project === project);
      const letters = [..."CUD"].filter((l) => mine.some((x) => !x.legacy && x.ops.includes(l))).join("");
      return [letters, ...(mine.some((x) => x.legacy) ? ["an old write"] : [])].filter(Boolean).join(", ");
    };
    attention.push({
      kind: "multi-writer",
      severity: "warn",
      project: who[0] ?? "",
      text: `${a.kind[0]!.toUpperCase()}${a.kind.slice(1)} "${a.name}" in ${a.holder.name} is changed by ${who.length} projects: ${who.map((p) => `${p} (${how(p)})`).join(", ")}`,
      target: { type: "catalog", id: a.key },
    });
  }
  for (const x of u.unknown)
    attention.push({ kind: "unknown-asset", severity: "info", project: x.project, text: `A relationship uses "${x.asset}", which ${x.holder} does not list as its data`, target: null });
  const shared =
    u.mode === "hub"
      ? {
          elements: u.elements.length,
          linkedCopies: u.elements.reduce((n, e) => n + e.usedBy.length, 0),
          assets: u.assets.length,
          sharedAssets: u.assets.filter((a) => a.flags.includes("used-by-several")).length,
          multiWriter: u.assets.filter((a) => a.flags.includes("several-writers")).length,
          ...(u.partial ? { partial: true as const } : {}),
        }
      : null;
  return { attention, shared };
}

export function whoOf(hub: HubCtx, c: Context): Who {
  return c.get("dpWho") ?? signedOutWho(hub.readOnly);
}

/**
 * The caller as they act in one project (`id`: null in a server of one project): their role there, the permissions it gives (none without
 * access) and what it cannot see. What a route of the hub reads of a project's model goes through `e.ctx().sightFor(whoIn(...))`.
 */
export function whoIn(hub: HubCtx, c: Context, p: { id: string | null; root: string }): Who {
  const who = whoOf(hub, c);
  return who.user ? actingAs(who, hub.auth.access(who.user.name, p.id, p.root)) : who;
}

/** The project of an entry as `whoIn` takes it. */
export const placeOf = (hub: Pick<HubCtx, "mode">, e: Pick<HubEntry, "id" | "root">): { id: string | null; root: string } => ({ id: hub.mode === "hub" ? e.id : null, root: e.root });

/** Whether the caller has a rule in any project they may open: then a route of the hub that is not filtered is refused to them (readFilters.ts). */
export function ruleAnywhere(hub: HubCtx, c: Context): boolean {
  return hasRuleIn(hub, whoOf(hub, c).user?.name);
}

/** The same for a person by name (undefined: nobody is signed in). */
export const hasRuleIn = (hub: Pick<HubCtx, "mode" | "auth" | "entries">, name: string | undefined): boolean => name !== undefined && hub.entries().some((e) => ruleAt(hub, name, e) !== null);

/** Whether the caller's role has a rule in a project they may open, as far as roles can be read: what they are told about themselves (`partial`). */
export function knownRuleAnywhere(hub: HubCtx, c: Context): boolean {
  const name = whoOf(hub, c).user?.name;
  if (name === undefined) return false;
  return hub.entries().some((e) => {
    const rule = ruleAt(hub, name, e);
    return rule !== null && rule !== "unknown";
  });
}

/** 403 unless the request may do hub administration (the hub permission `hub.admin`; everyone when sign-in is off). */
export function needAdmin(hub: HubCtx, c: Context): void {
  const why = decide("hub.admin", whoOf(hub, c), "main");
  if (why) throw new HttpError(403, why);
}

/** 403 unless the request may do `action` on credentials ("credentials": change them, back up, restore; "credentials.check": list, test). */
export function needCredentials(hub: HubCtx, c: Context, action: "credentials" | "credentials.check"): void {
  const why = decide(action, whoOf(hub, c), "main");
  if (why) throw new HttpError(403, why);
}

/**
 * Whether the caller may change BMO's settings, which a hub has once for all its projects: the hub permission `bmo.settings`, held by the
 * person. Not with a rule in any project: the settings say where the prompts of people who see everything go.
 */
export const maySetBmo = (hub: HubCtx, c: Context): boolean => decide("bmo.settings", whoOf(hub, c), "main") === null && !ruleAnywhere(hub, c);

/** A project as the home page reads it for the caller. */
function homeProject(hub: HubCtx, c: Context, e: HubEntry): HomeProject {
  const who = whoIn(hub, c, placeOf(hub, e));
  return {
    id: e.id,
    name: e.name,
    catalog: e.catalog,
    root: e.root,
    inPart: ruleOf(who) !== null,
    load: () => {
      const x = e.ctx();
      const sight = x.sightFor(who);
      const seen = sight && { sight, person: who.user?.name ?? null, refSources: x.refSources };
      return { project: x.project, drafts: x.drafts, seen, contracts: () => contractCode(x.project), noLinesExpected: x.noLinesExpected };
    },
  };
}

export function hubInfo(hub: HubCtx, c: Context): HubInfo {
  const who = whoOf(hub, c);
  const canAdmin = decide("hub.admin", who, "main") === null;
  // The reason can name a folder of this computer and other projects: only people who run the hub get it.
  const codeProblem = (e: HubEntry): { codeProblem?: string } => {
    const why = e.codeProblem?.();
    return why ? { codeProblem: canAdmin ? problemSaid(why) : CODE_OFF_FOR_OTHERS } : {};
  };
  return {
    mode: hub.mode,
    name: hub.name(),
    catalog: hub.catalogId,
    canAdmin,
    canManagePeople:
      heldHub(who).includes("hub.admin") ||
      (!!who.user && hub.entries().some((e) => !!hub.auth.access(who.user!.name, hub.mode === "single" ? null : e.id, e.root)?.permissions.includes("people.manage"))),
    credentials: decide("credentials", who, "main") === null ? "manage" : decide("credentials.check", who, "main") === null ? "check" : null,
    canSetBmo: maySetBmo(hub, c),
    loginRequired: who.loginRequired,
    me: who.user,
    readOnly: !!who.readOnlyServer,
    dp: version(),
    projects: visibleEntries(hub, c).map((e) => {
      const r = who.user && !who.readOnlyServer ? (hub.mode === "hub" ? (hub.auth.roleIn(who.user.name, e.id) ?? who.role) : who.role) : who.user ? "viewer" : null;
      const role = r === "none" ? null : r; // not listed (visibleEntries); narrows the type
      try {
        const ws = e.ctx().project.workspace;
        return { id: e.id, name: e.name || ws.name, description: ws.description || "", path: e.path, error: null, ...codeProblem(e), catalog: e.catalog, role };
      } catch (err) {
        // What is wrong with a model can name any part of it.
        const error = who.user && hub.auth.roleAndRule(who.user.name, placeOf(hub, e).id, e.root)?.rule ? CANNOT_FILTER : (err as Error).message;
        return { id: e.id, name: e.name || e.id, description: "", path: e.path, error, ...codeProblem(e), catalog: e.catalog, role };
      }
    }),
  };
}

/** The most `recent` values that `GET /api/home/diagrams` looks at. */
const RECENT_MAX = 12;

export function registerHub(app: Hono, hub: HubCtx): void {
  app.get("/api/hub", (c) => {
    syncVisible(hub, visibleEntries(hub, c));
    return c.json(hubInfo(hub, c));
  });

  /**
   * The folders inside the hub a new project can use, for "How do you want to start?" (HUB-01): names only, for a person with
   * `hub.admin`, asked before the disk is read. A single project has none, so the route is a hub's.
   */
  const { folders } = hub;
  if (folders)
    app.get("/api/hub/folders", (c) => {
      needAdmin(hub, c);
      return c.json(folders() satisfies HubFoldersAnswer);
    });

  app.get("/api/home", (c) => {
    const visible = visibleEntries(hub, c);
    const projects = visible.map((e) => homeProject(hub, c, e));
    // In a hub, the catalog's own card comes last and its problems show like any project's.
    syncVisible(hub, visible);
    const models = usageModels(hub, c, visible);
    const catalogUpdates = updatesSeen(hub, visible, models);
    return c.json(homeSummary(hub.name(), hub.mode, projects, { ...usageAttention(usageOf(hub, models)), catalogUpdates, hidden: hiddenParts(hub, c, visible) }));
  });

  /**
   * The person's notices in each project they may open (`visibleEntries`, the catalog included when it is listed there), for
   * the home page's "N new" (Wave 34): the keys that tell a new notice from a seen one (subject, kind, at, sig, change), never
   * its text or its target. A subject names a thread, draft or decision by its ID, and a decision's sig holds its flag texts:
   * sent only for projects the person may open. The same query and names as GET /api/notices (routes/notices.ts). Reads
   * only: no catalog sync. A project that cannot be loaded is left out (its card says why).
   */
  app.get("/api/home/notices", (c) => {
    const user = whoOf(hub, c).user;
    const q = noticeQuery(c, !!user);
    const now = hub.now();
    const projects: HomeNotices["projects"] = [];
    for (const e of visibleEntries(hub, c)) {
      try {
        const x = e.ctx();
        x.project.reloadIfChanged();
        const r = projectNotices({
          ...noticeStores(x, x.sightFor(whoIn(hub, c, placeOf(hub, e))), user?.name ?? null),
          me: user ? [user.name] : signedOutNames(q.me, x.gitName()),
          signedIn: !!user,
          since: q.since,
          now,
        });
        projects.push({ id: e.id, scope: x.noticeScope, notices: r.notices.map(({ subject, kind, at, sig, change }) => ({ subject, kind, at, sig, change })), total: r.total });
      } catch {
        /* cannot be loaded */
      }
    }
    return c.json({ now: new Date(now).toISOString(), projects } satisfies HomeNotices);
  });

  /**
   * The diagrams and flows that a person opened last (CAN-14), which their browser keeps as keys: `?recent=<project ID>/<diagram key>`, of which it
   * looks at `RECENT_MAX`. Titles and pictures of main as they see it. One that is gone, one that is hidden from them and one of a project that they may not
   * open are left out alike, and nothing says so. Reads only: no catalog sync.
   */
  app.get("/api/home/diagrams", (c) => {
    const asked = (c.req.queries("recent") ?? []).slice(0, RECENT_MAX).flatMap((recent) => {
      const cut = recent.indexOf("/"); // no project ID has one
      return cut < 0 ? [] : [{ project: recent.slice(0, cut), key: recent.slice(cut + 1) }];
    });
    const wanted = new Set(asked.map((a) => a.project));
    const projects = visibleEntries(hub, c).flatMap((e) => (wanted.has(e.id) ? [homeProject(hub, c, e)] : []));
    return c.json({ diagrams: homeDiagrams(projects, asked) } satisfies HomeDiagrams);
  });

  /** The shared catalog's elements (empty without a catalog), for "add from the catalog" and "link". */
  app.get("/api/catalog", (c) => {
    const catalog = catalogSeen(hub, whoOf(hub, c).user?.name);
    return c.json(catalog ? catalogEntries(catalog) : []);
  });

  /** Git history of the projects' models (DRF-06): `?project=<id>` for one, `?limit=` (default 20, at most 100). */
  app.get("/api/history", (c) => {
    const want = c.req.query("project") || null;
    const limit = Math.max(1, Math.min(100, Number(c.req.query("limit")) || 20));
    const list: { id: string; project: Project; models: GitModels; mayCommit: boolean; sight: Sight | null }[] = [];
    // One commit can change several projects: what a person cannot see in any of them counts, also in one that was not asked for.
    const hidden: HiddenOf[] = [];
    for (const e of visibleEntries(hub, c)) {
      const asked = !want || e.id === want;
      const who = whoIn(hub, c, placeOf(hub, e));
      const inPart = ruleOf(who) !== null;
      if (!asked && !inPart) continue;
      try {
        const x = e.ctx();
        const sight = x.sightFor(who);
        if (sight) hidden.push(hiddenOf(x.project, x.gitModels, sight));
        if (asked) list.push({ id: e.id, project: x.project, models: x.gitModels, mayCommit: decide("commit", who, "main") === null, sight });
      } catch {
        // It cannot be loaded.
        if (inPart) hidden.push(allHiddenOf(path.join(e.root, ARCH_DIR)));
      }
    }
    if (want && !list.length) throw new HttpError(404, `No project "${want}".`);
    return c.json({
      projects: list.map((p) => {
        const changes = uncommitted(p.project, p.models, p.sight);
        const row = { project: p.id, git: !!p.models.get(), uncommitted: changes, noCommitYet: changes === null && noCommitYet(p.models), mayCommit: p.mayCommit };
        return p.sight ? { ...row, partial: true as const } : row;
      }),
      commits: history(list, limit, hidden),
    } satisfies HistoryList);
  });

  /** Who uses which shared element and which data, across the projects (one project when not a hub). */
  app.get("/api/catalog/usage", (c) => {
    const visible = visibleEntries(hub, c);
    syncVisible(hub, visible);
    return c.json(usageOf(hub, usageModels(hub, c, visible)));
  });
}

/** Integration credentials (SEC-06): who may do what is `credentials` and `credentials.check` (auth.ts). Values are write-only. */
export function registerCredentials(app: Hono, hub: HubCtx, store: CredentialStore, fetchFn: Fetch): void {
  const name = (n: string) => decodeURIComponent(n);
  const text = (b: Record<string, unknown>, key: string): string => {
    const v = b[key];
    if (typeof v !== "string" || !v) throw new ModelError(`"${key}" must be text.`);
    return v;
  };

  app.get("/api/credentials", (c) => {
    needCredentials(hub, c, "credentials.check");
    return c.json(store.list());
  });
  app.post("/api/credentials", async (c) => {
    needCredentials(hub, c, "credentials");
    store.add(await objBody(c));
    return c.json({ ok: true });
  });
  // The fixed paths come before the `:name` routes.
  app.post("/api/credentials/backup", async (c) => {
    needCredentials(hub, c, "credentials");
    const b = await objBody(c);
    const to = text(b, "to");
    if (!path.isAbsolute(to)) throw new ModelError("Give the backup file as an absolute path.");
    return c.json(writeBackup(store, to, text(b, "passphrase"), readSettingsText(store.root), checkSettingsText) satisfies CredentialBackupAnswer);
  });
  app.post("/api/credentials/restore", async (c) => {
    needCredentials(hub, c, "credentials");
    const b = await objBody(c);
    const from = text(b, "from");
    if (!path.isAbsolute(from)) throw new ModelError("Give the backup file as an absolute path.");
    const confirm = Array.isArray(b.confirm) && b.confirm.every((x) => typeof x === "string") ? (b.confirm as string[]) : undefined;
    const payload = readBackup(from, text(b, "passphrase"));
    // A backup can carry BMO settings, and those change only with `bmo.settings` (the settings choose where prompts, and the
    // stored key, are sent): a `credentials` holder without it may restore credentials, never settings.
    const bmo = restorePlan(store, payload, readSettingsText(store.root)).bmoSettings;
    if (bmo === "add" || bmo === "replace") {
      const why = decide("bmo.settings", whoOf(hub, c), "main") ?? (ruleAnywhere(hub, c) ? NEEDS_WHOLE : null); // as `PUT /api/bmo/settings`
      if (why) throw new HttpError(403, `This backup ${bmo === "add" ? "adds" : "replaces"} the BMO settings. ${why}`);
    }
    try {
      return c.json(
        restoreBackup(store, payload, {
          confirm,
          currentBmoText: readSettingsText(store.root),
          checkBmo: checkSettingsText,
          writeBmo: (t) => writeSettingsText(store.root, t),
        }) satisfies CredentialRestoreAnswer,
      );
    } catch (e) {
      if (e instanceof RestoreNeedsConfirm) return c.json({ detail: e.message, plan: e.plan, confirm: confirmationFor(e.plan) }, 409);
      throw e;
    }
  });
  app.post("/api/credentials/:name/test", async (c) => {
    needCredentials(hub, c, "credentials.check");
    const n = name(c.req.param("name"));
    if (!store.has(n)) throw new HttpError(404, `There is no credential "${n}".`);
    return c.json((await testCredential(store, n, { fetch: directFetchOf(fetchFn), root: store.root, git: { roots: () => hub.entries().map((e) => e.root) } })) satisfies CredentialTestAnswer);
  });
  app.put("/api/credentials/:name", async (c) => {
    needCredentials(hub, c, "credentials");
    const b = await objBody(c);
    store.rotate(name(c.req.param("name")), b.value, b.host);
    return c.json({ ok: true });
  });
  app.patch("/api/credentials/:name", async (c) => {
    needCredentials(hub, c, "credentials");
    store.update(name(c.req.param("name")), await objBody(c));
    return c.json({ ok: true });
  });
  app.delete("/api/credentials/:name", (c) => {
    needCredentials(hub, c, "credentials");
    store.remove(name(c.req.param("name")));
    return c.json({ ok: true });
  });
}

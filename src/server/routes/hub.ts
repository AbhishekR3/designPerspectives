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
import { catalogEntries, sharedUsage } from "../../core/catalog.js";
import { homeSummary, type HomeProject } from "../../core/homeSummary.js";
import { history, noCommitYet, uncommitted } from "../../core/history.js";
import type { GitModels } from "../../core/git.js";
import { projectNotices } from "../../core/notices.js";
import { CANNOT_FILTER } from "../../shared/hidingWords.js";
import type { Project } from "../../core/project.js";
import type {
  CredentialBackupAnswer,
  CredentialRestoreAnswer,
  CredentialTestAnswer,
  CatalogUpdate,
  HistoryList,
  HomeNotices,
  HomeSummary,
  HubFoldersAnswer,
  HubInfo,
  AttentionItem,
  SharedUsage,
} from "../../shared/types.js";
import { actingAs, decide, heldHub, signedOutWho, type Who } from "../auth.js";
import type { Auth } from "../auth.js";
import type { Ctx } from "../routeContext.js";
import { HttpError, objBody } from "../routeContext.js";
import { noticeQuery, signedOutNames } from "./notices.js";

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
const syncVisible = (hub: HubCtx, c: Context): void => hub.sync?.(visibleEntries(hub, c).map((e) => e.id));

/** Every loadable project's main model that the user may see; the catalog's definitions are used either way. */
function usageOf(hub: HubCtx, c: Context): SharedUsage {
  const projects: { id: string; ws: import("../../core/workspace.js").Workspace }[] = [];
  let catalog = null;
  const seen = new Set(visibleEntries(hub, c).map((e) => e.id));
  for (const e of hub.entries()) {
    if (!e.catalog && !seen.has(e.id)) continue;
    try {
      const p = e.ctx().project;
      p.reloadIfChanged();
      if (e.catalog) catalog = p.workspace;
      else projects.push({ id: e.id, ws: p.workspace });
    } catch {
      /* a project that cannot load is reported on its card */
    }
  }
  return sharedUsage(projects, catalog);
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
export const placeOf = (hub: HubCtx, e: Pick<HubEntry, "id" | "root">): { id: string | null; root: string } => ({ id: hub.mode === "hub" ? e.id : null, root: e.root });

/** Whether the caller has a rule in any project they may open: then a route of the hub that is not filtered is refused to them (readFilters.ts). */
export function ruleAnywhere(hub: HubCtx, c: Context): boolean {
  const { user } = whoOf(hub, c);
  return !!user && hub.entries().some((e) => !!hub.auth.roleAndRule(user.name, placeOf(hub, e).id, e.root)?.rule);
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
    loginRequired: who.loginRequired,
    me: who.user,
    readOnly: !!who.readOnlyServer,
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

export function registerHub(app: Hono, hub: HubCtx): void {
  app.get("/api/hub", (c) => {
    syncVisible(hub, c);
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
    const projects: HomeProject[] = visibleEntries(hub, c).map((e) => ({
      id: e.id,
      name: e.name,
      catalog: e.catalog,
      root: e.root,
      load: () => {
        const x = e.ctx();
        return { project: x.project, drafts: x.drafts };
      },
    }));
    // In a hub, the catalog's own card comes last and its problems show like any project's.
    syncVisible(hub, c);
    const seen = new Set(projects.map((p) => p.id));
    const catalogUpdates = (hub.updates?.() ?? [])
      .map((u) => ({ ...u, projects: u.projects.filter((p) => seen.has(p.project)) }))
      .filter((u) => u.projects.length)
      .slice(0, 10);
    return c.json(homeSummary(hub.name(), hub.mode, projects, { ...usageAttention(usageOf(hub, c)), catalogUpdates }));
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
          project: x.project,
          drafts: x.drafts,
          comments: x.comments,
          checklist: x.checklist.list(),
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

  /** The shared catalog's elements (empty without a catalog), for "add from the catalog" and "link". */
  app.get("/api/catalog", (c) => {
    const cat = hub.entries().find((e) => e.catalog);
    return c.json(cat ? catalogEntries(cat.ctx().project.workspace) : []);
  });

  /** Git history of the projects' models (DRF-06): `?project=<id>` for one, `?limit=` (default 20, at most 100). */
  app.get("/api/history", (c) => {
    const want = c.req.query("project") || null;
    const limit = Math.max(1, Math.min(100, Number(c.req.query("limit")) || 20));
    const list: { id: string; project: Project; models: GitModels; mayCommit: boolean }[] = [];
    for (const e of visibleEntries(hub, c)) {
      if (want && e.id !== want) continue;
      try {
        const x = e.ctx();
        const who = whoIn(hub, c, { id: hub.mode === "hub" ? e.id : null, root: e.root });
        list.push({ id: e.id, project: x.project, models: x.gitModels, mayCommit: decide("commit", who, "main") === null });
      } catch {
        /* cannot be loaded */
      }
    }
    if (want && !list.length) throw new HttpError(404, `No project "${want}".`);
    return c.json({
      projects: list.map((p) => {
        const changes = uncommitted(p.project, p.models);
        return { project: p.id, git: !!p.models.get(), uncommitted: changes, noCommitYet: changes === null && noCommitYet(p.models), mayCommit: p.mayCommit };
      }),
      commits: history(list, limit),
    } satisfies HistoryList);
  });

  /** Who uses which shared element and which data, across the projects (one project when not a hub). */
  app.get("/api/catalog/usage", (c) => {
    syncVisible(hub, c);
    return c.json(usageOf(hub, c));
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
      const why = decide("bmo.settings", whoOf(hub, c), "main");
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

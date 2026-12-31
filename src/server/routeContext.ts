/** What the route modules share: the project, drafts and git readers, the model version a request
 *  selects, and the small request-parsing helpers. */

import { AsyncLocalStorage } from "node:async_hooks";
import type { Context, MiddlewareHandler } from "hono";
import * as diagrams from "../core/diagrams.js";
import { diffModels } from "../core/diff.js";
import { Drafts } from "../core/drafts.js";
import { codeFolderNow, DiskCode, diskCodeOf, type CodePlace, type CodeSource } from "../core/codeFiles.js";
import { closedCode, closedIn, hideFolders } from "../core/codeView.js";
import type { DotRule } from "../core/dotPaths.js";
import { DotPathList } from "../core/dotPathList.js";
import { ownFolderTest } from "../assistant/fileGate.js";
import { currentBranch, GitCodes, GitModels, gitUserName, listRefs, UnreadableModel } from "../core/git.js";
import { GitError } from "../core/gitRun.js";
import { isoDay } from "../shared/decisionAlerts.js";
import { decisionSummary } from "../core/decisions.js";
import { CredentialStore, type KeySource } from "../core/credentials.js";
import type { Backend } from "../assistant/backend.js";
import type { CommandOptions } from "../assistant/commandBackend.js";
import * as flows from "../core/flows.js";
import { cleanAttacher, isObj, type Fetch, type Obj } from "../core/util.js";
import * as ops from "../core/modelEdits.js";
import { pinnedDiagrams } from "../core/pins.js";
import { buildIndex, elementSummary, relationshipSummary } from "../core/modelEdits.js";
import { lensData, lensesOf, SECTIONS, styleData, type Sidecar } from "../core/designPerspectivesFile.js";
import { readRules } from "../core/rules/settings.js";
import { NotFound, Project, version, type ModelSource, type StepWay } from "../core/project.js";
import { NOTHING_HIDDEN, type HiddenSet, type HideRule } from "../core/visibility.js";
import { needSeenStep } from "../core/seenDrafts.js";
import { editSeen, HiddenPart } from "../core/visibleEdit.js";
import { isVisibleModel, realOf, sightOf, type Sight, type VisibleModel } from "../core/visibleModel.js";
import { Recovery } from "../core/recovery.js";
import { removeHalfDrafts } from "../core/applyStep.js";
import { usersPath } from "../core/users.js";
import type { Workspace } from "../core/workspace.js";
import type { AppState, Decision, DraftInfo, Lens, PartialView, Permission, Permissions, SessionUser, Style } from "../shared/types.js";
import { CANNOT_FILTER } from "../shared/hidingWords.js";
import { PERMISSION_INFO } from "../shared/permissions.js";
import { actingAs, Auth, decide, defaultLensFor, heldPermissions, OPEN_PATHS, permissions, personOf, readableAsCode, ruleOf, signedOutWho, type AuthOptions, type Who } from "./auth.js";
import { AGENT_KEEPS_MAIN, AgentAuth, agentOptions, authFor, keepsHouse, type AgentIdentity } from "./agentAuth.js";
import { audienceOf } from "./audience.js";
import { TestSession } from "./testSession.js";
import { canExportHere, canOpenHere, type Opener } from "./openLocal.js";
import { TraceStore } from "../core/traces.js";
import { ChecklistStore, checklistPath } from "../core/checklist.js";
import { ReferenceStore, referencePath } from "../core/reference.js";
import { CommentStore, commentsPath, targetNamesIn } from "../core/comments.js";
import { noticeScope } from "../core/notices.js";
import { AttachmentStore, attachmentsPath } from "../core/attachments.js";
import { keptHashes, type RefSources } from "../core/attachmentRefs.js";
import { logError } from "../core/logContext.js";
import path from "node:path";

/** An HTTP error with a status code; the body is {"detail": message}. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The model version a request works on (header X-DP-Model) and the one it is compared with (header X-DP-Compare).
 *
 * All of it but `ref`, `real`, `realCmp`, `hidden` and `cmpHidden` is what the person may see: for a person whose role has a "Cannot see"
 * list the versions are without the hidden parts, and the code without the files that only those parts hold (Wave 19, SEC-04). A route that
 * shows or changes the model needs nothing else. One that says what is wrong, missing or unused reads `real` with `hidden` beside it, since
 * the version without those parts would make it say untrue things.
 */
export interface Selection {
  src: ModelSource;
  /** The version as dp's own files name it, with the draft's ID on disk. Never for an answer: that is `shownRef`, which has a stand-in for the ID of a draft whose title the person is not told. */
  ref: string;
  shownRef: string;
  title: string;
  cmp: ModelSource | null;
  /** As an answer gives it. */
  cmpRef: string | null;
  cmpTitle: string | null;
  /** Where each version reads source files from. */
  code: CodeSource;
  cmpCode: CodeSource | null;
  /** Files the shown draft plans to edit, and those of the draft it is compared with. */
  readonly planned: string[];
  /** The signed-in person making the request, or whose agent makes it, else null (`personOf` in auth.ts): who changed a draft (`changed` in draft.json, DRF-03). */
  person: string | null;
  /** What the person's role sees of this project's versions; null: everything. */
  sight: Sight | null;
  /** The versions behind `src` and `cmp`: the same objects for a person who sees everything. Never for an answer as they are. */
  real: ModelSource;
  realCmp: ModelSource | null;
  /** What `src` and `cmp` leave out, as of now (an edit in this request counts); NOTHING_HIDDEN for a person who sees everything. */
  readonly hidden: HiddenSet;
  readonly cmpHidden: HiddenSet;
  /** AppOptions.viewAs: where the marks go, when the model holds no hidden part that would say so. */
  marks?: Omit<PartialView, "role">;
}

const hiddenOf = (version: ModelSource | null): HiddenSet => (version && isVisibleModel(version) ? version.hidden : NOTHING_HIDDEN);

/**
 * A version's code as the request shows it: without the project's own folders and, with `hidden`, without the files that only hidden parts
 * hold (`closedCode`). `hiddenBy` and `ownFolderTest` (core/codeView.ts) take the test of a source that is wrapped already for all there is
 * to it. The test is made per call, so a folder made since still counts.
 */
export const seenCode = (project: Project, source: CodeSource, hidden: (() => HiddenSet) | null): CodeSource =>
  hidden ? closedCode(project, source, hidden) : hideFolders(source, ownFolderTest(project, source));

/** What `canStep` answered for a step, for as long as neither its model nor main changes: the page asks with every state. */
const mayTake = new WeakMap<object, { of: string; may: boolean }>();

/** Whether the step that an undo or a redo of `project` (main or a draft) would take can be taken by a person with this rule. `code`: the code folder. */
function canStep(sight: Sight, main: Project, project: Project, code: CodeSource, way: StepWay): boolean {
  const step = (way === "undo" ? project.undoStack : project.redoStack).at(-1);
  if (!step) return false;
  const of = [JSON.stringify(sight.rule), main.revision, project.revision].join("|");
  const known = mayTake.get(step);
  if (known?.of === of) return known.may;
  let may = true;
  try {
    needSeenStep(sight, project, code, way);
  } catch {
    may = false; // the request that takes the step says why
  }
  mayTake.set(step, { of, may });
  return may;
}

/** Errors whose body holds only what the person may see (`markSeen`). */
const SEEN = new WeakSet<Error>();
/** Say that an error (its message, and the conflicts or the preview it carries) was filtered for the person: `onError` in app.ts then sends it to a person with a rule too, instead of PARTS_HIDDEN. */
export function markSeen<E extends Error>(e: E): E {
  SEEN.add(e);
  return e;
}
export const isSeen = (e: Error): boolean => SEEN.has(e);

/** The two code sources of a comparison, for `diffModels`. */
export function codePair(sel: Selection) {
  return sel.cmpCode ? { before: sel.cmpCode, after: sel.code, planned: sel.planned } : undefined;
}

/** The request's user and what they may do (see auth.ts); `state()` without it acts as before sign-in existed. */
export interface Access {
  me: SessionUser | null;
  loginRequired: boolean;
  can: Permissions;
  /** The permissions the user holds in this project (`heldPermissions`). */
  permissions: Permission[];
  /** Lens for a signed-in user's role, or null for the model-based default. */
  defaultLens: string | null;
  canDiscard: (d: DraftInfo) => boolean;
  /** Whether the user may change the draft: its model, planned code, title and details. */
  canEdit: (d: DraftInfo) => boolean;
  /** Whether the user may see where on this computer a code folder of its own is (in a hub: `hub.admin`). */
  codePath: boolean;
  /** The request is a coding agent's: it is not told of a draft's Deprecated marks. */
  agent: boolean;
}

/** The code folder as the person may see it: in a hub, one apart from the project can be anywhere on this computer, so only people who run the hub get its whole path, and everyone else its name. */
function shownCodeRoot(project: Project, access: Access | undefined): Pick<AppState, "codeRoot" | "codeOff"> {
  const { root, codeRoot } = project;
  const codeOff = codeFolderNow(project);
  if (codeRoot === null || codeOff !== null) return { codeRoot: null, ...(codeOff === null ? {} : { codeOff }) };
  return { codeRoot: codeRoot === root || access?.codePath !== false ? codeRoot : path.basename(codeRoot) };
}

/** `wrong`: the IDs of the checklist's assumptions marked wrong (`wrongIds`), for each decision's `assumptionsWrong`. `disk`: the code folder, which an undo can write to. */
export function state(
  project: Project,
  readOnly = false,
  sel?: Selection,
  drafts?: Drafts,
  gitModels?: GitModels,
  access?: Access,
  wrong: ReadonlySet<string> = new Set(),
  disk: CodeSource = new DiskCode(null),
  noLinesExpected = false,
): AppState {
  const src = sel?.src ?? project;
  const sight = sel?.sight ?? null;
  const legacyEdit = !(readOnly || src.readOnly);
  const can: Permissions = access?.can ?? {
    editThis: legacyEdit,
    createDraft: !readOnly,
    applyDraft: !readOnly,
    discardDraft: !readOnly && (sel?.ref ?? "main").startsWith("draft:"),
    comment: !readOnly,
    attach: !readOnly,
    import: !readOnly,
    test: !readOnly,
    checklist: !readOnly,
    reference: !readOnly,
    propose: !readOnly && (sel?.ref ?? "main") === "main",
    // Opening a file on this computer and making an export are decided per request (the request's address): without one, never.
    openLocal: false,
    exportHere: false,
  };
  const draftList = drafts?.list(sight) ?? [];
  const ws = src.workspace;
  const sc = src.sidecar;
  const real = realOf(src);
  const editable = real instanceof Project ? real : null;
  const steps = (way: StepWay, stack: readonly unknown[] | undefined): boolean => !!editable && !!stack?.length && (sight === null || canStep(sight, project, editable, disk, way));
  const canStepNow = { undo: steps("undo", editable?.undoStack), redo: steps("redo", editable?.redoStack) };
  const needsApply = (["undo", "redo"] as const).filter((way) => can.editThis && !can.applyDraft && canStepNow[way] && editable?.[`${way}Stack`].at(-1)?.[3]?.kind === "apply");
  const idx = buildIndex(ws);
  const lenses = lensesOf(sc);
  // A role's default lens that the model does not have (removed, or a typing slip in roles.json) falls back to Architect.
  const roleLens = access?.defaultLens == null ? null : lenses.some((l) => l.id === access.defaultLens) ? access.defaultLens : "architect";
  // Never for a person with a list: it would tell them that there is something, and who sees it.
  const audience = access?.me && !sight ? audienceOf(project, drafts, { src, ref: sel?.ref ?? "main" }, idx) : undefined;
  const listed = diagrams.diagramList(ws);
  const deprecated = drafts && sel?.ref.startsWith("draft:") && !access?.agent ? drafts.marksIn(sel.ref.slice("draft:".length), ws) : [];
  return {
    workspace: { name: ws.name, description: ws.description || "" },
    root: project.root,
    elements: [...idx.elements.keys()].map((e) => elementSummary(idx, e)),
    relationships: [...idx.relationships.values()].map(relationshipSummary),
    ...(noLinesExpected ? { noLinesExpected } : {}),
    diagrams: listed,
    pinned: pinnedDiagrams(ws, sc, listed).map((d) => d.key),
    tagGroups: sc.tagGroups.map((g) => ({
      name: g.name,
      ...(typeof g.description === "string" && g.description ? { description: g.description } : {}),
      values: g.values.map((v) => ({ name: v.name, color: v.color })),
    })),
    characteristics: sc.characteristics.map((c) => ({
      name: c.name,
      description: c.description,
      ...(typeof c.category === "string" ? { category: c.category } : {}),
      ...(typeof c.measure === "string" ? { measure: c.measure } : {}),
    })),
    costSettings: { currency: sc.cost.currency, bands: sc.cost.bands.map((b) => ({ name: b.name, max: b.max ?? null, color: b.color })) },
    rulesSettings: readRules(sc),
    lenses: lenses.map((l) => ({ ...lensData(l), defaultOverlay: l.defaultOverlay ?? null, builtin: l.builtin }) as unknown as Lens),
    defaultLens: roleLens ?? ([...idx.elements.keys()].some((id) => idx.kindOf(id) === "container") ? "engineer" : "architect"),
    flows: flows.listFlows(ws),
    decisions: src.decisions.map((d) => decisionSummary(d, wrong)),
    today: isoDay(),
    loadErrors: src.loadErrors,
    enums: ops.ENUMS,
    technologies: ops.technologyCatalog(idx),
    styles: Object.fromEntries(Object.entries(sc.styles).map(([k, v]) => [k, styleData(v) as Style])),
    canUndo: canStepNow.undo,
    canRedo: canStepNow.redo,
    ...(needsApply.length ? { stepNeedsApply: needsApply } : {}),
    // Not for a person with a rule: it can have been about a part they cannot see.
    ...(!sight && src === project && can.applyDraft && project.lostApply ? { lostApply: { ...project.lostApply, copy: project.lostApply.copy() } } : {}),
    ...shownCodeRoot(project, access),
    sections: [...SECTIONS],
    readOnly: !can.editThis,
    readOnlyServer: readOnly,
    me: access?.me ?? null,
    loginRequired: access?.loginRequired ?? false,
    can,
    permissions: access?.permissions ?? PERMISSION_INFO.map((i) => i.name).filter((p) => !readOnly || p === "open" || p === "bmo.run"),
    model: { ref: sel?.shownRef ?? "main", title: sel?.title ?? "Main model" },
    version: `${src.revision}/${sel?.cmp?.revision ?? ""}`,
    dp: version(),
    drafts: access ? draftList.map((d) => ({ ...d, canDiscard: access.canDiscard(d) && !d.partial, canEdit: access.canEdit(d) })) : draftList,
    git: (() => {
      const repo = gitModels?.get();
      return repo ? { branch: currentBranch(repo), refs: listRefs(repo) } : null;
    })(),
    compare: sel?.cmp && sel.cmpRef ? { against: sel.cmpRef, title: sel.cmpTitle ?? sel.cmpRef, summary: diffModels(sel.cmp, src, sel.cmpRef, codePair(sel)).summary } : null,
    ...(sight && isVisibleModel(src) ? { partial: { role: sight.rule.name, ...(sel?.marks ?? src.marks) } } : {}),
    ...(audience ? { audience } : {}),
    ...(deprecated.length ? { deprecated } : {}),
  };
}

/** Who asks, with the role they have in this project now and not when the request began: for asking again after a wait. */
export function actingNow(ctx: Ctx, c: Context): Who {
  const w = ctx.who(c);
  if (!w.user) return w;
  return actingAs(w, ctx.auth.roleAndRule(w.user.name, ctx.projectId ?? null, ctx.project.root)?.role ?? null);
}

// ---------------------------------------------------------------- request body helpers

export async function body(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(422, "The request body is not valid JSON.");
  }
}

export async function objBody(c: Context): Promise<Obj> {
  const b = await body(c);
  if (!isObj(b)) throw new HttpError(422, "The request body must be a JSON object.");
  return b;
}

/**
 * The shared checks of an update list (`{<idKey>, patch}` entries applied as one edit, 1 to 1000 of them): a list, only those two
 * keys, a non-empty id, a patch of the allowed kind, no id twice. The options word the messages.
 */
export function updateList(b: Obj, o: { idKey: string; idWhat: string; patchWhat: string; nullPatch: boolean; listedTwice(id: string): string }): { id: string; patch: Obj | null }[] {
  const list = b.updates;
  if (!Array.isArray(list) || list.length === 0 || list.length > 1000) throw new HttpError(422, `"updates" must be a list of 1 to 1000 changes: {${o.idKey}, patch}.`);
  const seen = new Set<string>();
  return list.map((u, i) => {
    if (!isObj(u) || Object.keys(u).some((k) => k !== o.idKey && k !== "patch")) throw new HttpError(422, `updates[${i}] must be an object with only "${o.idKey}" and "patch".`);
    const id = u[o.idKey];
    if (typeof id !== "string" || id === "") throw new HttpError(422, `updates[${i}].${o.idKey} must be ${o.idWhat}.`);
    if (!(o.nullPatch && u.patch === null) && !isObj(u.patch)) throw new HttpError(422, `updates[${i}].patch must be ${o.patchWhat}.`);
    if (seen.has(id)) throw new HttpError(422, o.listedTwice(id));
    seen.add(id);
    return { id, patch: u.patch as Obj | null };
  });
}

export function needStr(o: Obj, key: string): string {
  if (typeof o[key] !== "string") throw new HttpError(422, `"${key}" is required and must be text.`);
  return o[key] as string;
}

export function optStr(o: Obj, key: string): string | null {
  const v = o[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new HttpError(422, `"${key}" must be text.`);
  return v;
}

export function num(v: unknown, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) throw new HttpError(422, `${what} must be a number.`);
  return n;
}

export function point(v: unknown, what: string): { x: number; y: number } {
  if (!isObj(v)) throw new HttpError(422, `${what} must be an object with x and y.`);
  return { x: num(v.x, `${what}.x`), y: num(v.y, `${what}.y`) };
}

/** Write the box sizes of a request into a diagram's layout: `{w, h}` per ID, at least 80 by 50; null removes the size. */
export function setSizes(lay: { sizes: Record<string, { w: number; h: number }> }, sizes: Obj): void {
  for (const [id, v] of Object.entries(sizes)) {
    if (v === null) delete lay.sizes[id];
    else {
      if (!isObj(v)) throw new HttpError(422, "A size must be an object with w and h.");
      lay.sizes[id] = { w: Math.max(80, num(v.w, "w")), h: Math.max(50, num(v.h, "h")) };
    }
  }
}

export function strList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new HttpError(422, `${what} must be a list of text.`);
  return v as string[];
}

// ---------------------------------------------------------------- the shared context

export interface AppOptions {
  /** The code folder: one a person named, or a place that was checked before, or that says why the project has none (HUB-04; a sentence that everyone who may open it can read). Default: the project's own folder. */
  codeRoot?: string | CodePlace | null;
  readOnly?: boolean;
  /** Users file for sign-in (default `<root>/.dp/users.json`; sign-in is off when it does not exist). */
  usersFile?: string | null;
  /** Clock in milliseconds for sessions and sign-in lockout (tests). */
  now?: () => number;
  /** Caps on sessions and on names with recorded sign-in failures (tests; see AUTH_LIMITS). */
  authLimits?: AuthOptions["limits"];
  /** Host names (as in the Host header, without the port; IPv6 in brackets) the server answers to.
   *  Default: the loopback names. null turns the check off (a server bound to another interface). */
  allowedHosts?: string[] | null;
  /** Folder of OpenTelemetry trace files (default `<project>/traces`). */
  tracesDir?: string | null;
  /** Hosts besides this machine that intercept points of the testing mode may forward to (--allow-target-host). */
  targetAllowHosts?: string[];
  /** The hub's reference folder (`<hub>/reference`); set by a hub for each project, absent for a single project. */
  hubReferenceDir?: string | null;
  /** Set: the testing mode is off for this app, and this says why (a project of a hub). */
  testingOff?: string | null;
  /** Set: no box of this project is expected to have a line, and this says why (a hub's shared catalog): the rule about boxes with no line then does not look (`FindingsInput.noLinesExpected`). */
  noLinesExpected?: string;
  /** Sign-in shared with other projects (a hub); default: this project's own. */
  auth?: Auth;
  /** This project's ID in a hub: requests act with the user's role in it (HUB-07). */
  projectId?: string | null;
  /** The hub's shared catalog model (HUB-06); absent or null: no catalog. */
  catalog?: () => Workspace | null;
  /** Where the key for credentials comes from; default: DP_SECRET_KEY, else dp's key file (tests inject a fixed key). */
  keys?: KeySource;
  /** Where credentials are kept (a hub's store); default: this project's `.dp/credentials.json`. */
  credentials?: CredentialStore;
  /** How the server calls other services (tests replace it); default: the global fetch. */
  fetch?: Fetch;
  /** Internal (the static export, src/export/): read no code folder at all. Code diagrams then show the mapped file names only,
   *  and nothing outside the model folder is read as code. Not a CLI option and not part of the public surface. */
  noCode?: boolean;
  /**
   * Internal (the static export with `--as ROLE`, src/export/): every request is answered as this role sees the project, whoever asks. The
   * folder holds the model without the hidden parts already, so where their marks go comes with it. Not a CLI option of the server.
   */
  viewAs?: { rule: HideRule; marks: Omit<PartialView, "role"> } | null;
  /**
   * Internal (Wave 36, PRO-12): the app answers a person's coding agent and nobody else, and this says whom it acts as (agentAuth.ts). `dp mcp`
   * sets it, for one project or a hub; `dp serve` never does, and no request or header can.
   */
  agent?: AgentIdentity;
  /** A backend for BMO runs, plugged in by code (tests and e2e: a fake). Never chosen by a request or the settings; without it BMO uses the direct backend the settings name. */
  bmoBackend?: Backend;
  /** How BMO's command backend starts its program (tests: a spawn they watch, shorter limits). Never the command itself:
   *  that is only ever the settings' `command.argv`. */
  bmoCommand?: CommandOptions;
  /**
   * Internal (Wave 16b, SEC-03): how a file on this computer is opened in its default app (openLocal.ts). `dp serve` passes
   * the system's opener only for a single project bound to a loopback address without --allow-host; a hub passes null, and
   * so does every other way of building the app (absent). Tests pass one that records the call. Not a CLI option.
   */
  opener?: Opener | null;
  /**
   * Internal (Wave 17a, DRF-07): this server answers the computer it runs on alone. `dp serve` sets it for a loopback address without
   * --allow-host, for a hub too. Only then does a request from this computer count as one, for what only a person here may do
   * (routes/commit.ts). False when absent. Not a CLI option.
   */
  localAdmin?: boolean;
  /** Internal (Wave 17c, DRF-07): what of the hub lies in the git repository at this shared folder (`GitPlace.common`); a hub sets it for each project. Absent: no hub. */
  inRepository?: ((common: string) => InRepository) | null;
  /** Internal (Wave 19, SEC-04): whether a person has a rule in any project of the hub that they may open; a hub sets it for each project. Absent: no hub. */
  ruleInHub?: ((person: string | undefined) => boolean) | null;
}

/** What of a hub one git repository holds: a push sends all of it. */
export interface InRepository {
  /** The projects, the catalog included, in the hub's order. `name`: as the pages of the hub say it, or the ID where `hub.json` has none. */
  projects: { id: string; name: string; root: string }[];
  /** The hub's own folder too, with its list of projects. */
  hub: boolean;
}

/** Everything the route modules work with, built once per app by `createContext`. */
export interface Ctx {
  readOnly: boolean;
  auth: Auth;
  /** The request's user and role (set by the sign-in middleware). */
  who: (c: Context) => Who;
  /** The request's user and what they may do on the selected version. */
  access: (c: Context) => Access;
  project: Project;
  drafts: Drafts;
  gitModels: GitModels;
  gitCodes: GitCodes;
  /** The code folder for what checks the model or writes a file (the scan, the import and its review, the coding plan, the
   *  read before a write): of the dot paths, only dp's built-in list. What a person is shown is `sel().code`. */
  disk: DiskCode;
  /** The dot paths this project adds on this computer (dotPathList.ts, SEC-02); the code a request shows follows them. */
  dotPaths: DotPathList;
  ok: (c: Context) => Response;
  /** The model version and comparison the current request selected, as the person sees them. */
  sel: () => Selection;
  /** The editable model of the selected version (403 for a read-only version): the real one, for undo, redo and `editIn`. What is shown comes from `sel().src`. */
  writable: () => Project;
  /** Change the selected version. For a person with a rule the change is made on what they see and then carried into the real model, or refused (visibleEdit.ts). */
  edit: <T>(fn: (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T, record?: boolean) => T;
  /**
   * The same for a model that is not the selected version, or that the caller holds already: `target.edit(fn, record)`, or through `view`, what
   * the person sees of `target` (`viewOf(target)`). A person with a rule never writes without a view: null is refused then.
   */
  editIn: <T>(target: Project, view: VisibleModel | null, fn: (ws: Workspace, sc: Sidecar, decisions: Decision[]) => T, record?: boolean) => T;
  /** What the request's person sees of a version that is not the selected one (`with`: versions whose hidden things are hidden in it too, such as a draft's base); null: all of it. */
  viewOf: (version: ModelSource, ...withThese: (ModelSource | null | undefined)[]) => VisibleModel | null;
  /**
   * What `who` sees of this project's versions, null for all of it: for a route of the hub, which has no selection of this project.
   * `who` is the person in this project (`whoIn` in routes/hub.ts); for one whose role was not looked up it throws.
   */
  sightFor: (who: Who) => Sight | null;
  draftId: (ref: string) => string;
  /** The ID on disk of the draft that the request names in its path or its body; NotFound for one that its person does not know (`Drafts.named`). The two headers went through it already. */
  draftIn: (given: string) => string;
  /** Middleware: reads X-DP-Model / X-DP-Compare and runs the rest of the request with that selection. */
  selectVersion: MiddlewareHandler;
  /** Trace files (traces.ts). */
  traces: TraceStore;
  /** The system testing session: intercept points, the run log, paused calls (testSession.ts). */
  testing: TestSession;
  /** Comments, ideas and questions (comments.ts); one store for the project, whatever version a request shows. */
  comments: CommentStore;
  /** The project's stored attachments (attachments.ts, Wave 16a); one store for the project, whatever version a request
   *  shows. Drafts never copy it: they carry references to its files. */
  attachments: AttachmentStore;
  /** The hashes of the stored files something refers to: a file in this set is never removed (DELETE
   *  /api/attachments/:hash, POST /api/attachments/remove-unused). attachmentRefs.ts `keptHashes`: main, each open draft and
   *  its base, the comments and the reference notes, what dp cannot read in any of them, and the undo and redo steps. */
  referencedHashes: () => ReadonlySet<string>;
  /** Where references to stored files are read from (attachmentRefs.ts): the main model, the drafts, the comments and the
   *  project's reference notes. */
  refSources: () => RefSources;
  /** Refuse (403, naming the permission) unless the request's person may attach a stored file (`attach`). A route that adds
   *  a stored file to a comment, an object, a diagram, a note or a decision calls it on top of the right to change that thing. */
  needAttach: (c: Context) => void;
  /** Who attaches and when, for a change of attachments (modelEdits.ts `AttachOptions`): `by` is the signed-in person, else
   *  git's user name, else "Anonymous" (never a name the request sends, as `proposed-by` of a decision), cleaned by
   *  util.ts `cleanAttacher`; `at` is now. */
  attachOptions: (c: Context) => ops.AttachOptions;
  /** The checklist (checklist.ts, REC-05); one list for the project, whatever version a request shows. */
  checklist: ChecklistStore;
  /** The project's reference notes (reference.ts, Wave 3); not part of the model, whatever version a request shows. */
  reference: ReferenceStore;
  /** The hub's reference notes when this project is in a hub, else null (a single project shows its own notes only). */
  hubReference: ReferenceStore | null;
  /** The hub's shared catalog model, or null (no hub, no catalog, or this is the catalog). */
  catalog: () => Workspace | null;
  /** Integration credentials (SEC-06): the hub's, or the project's own. */
  credentials: CredentialStore;
  fetch: Fetch;
  /** This project's ID in a hub, or null. */
  projectId: string | null;
  /** The BMO backend plugged in by code (a fake in tests), or null. */
  bmoBackend: Backend | null;
  /** How the command backend starts its program (AppOptions.bmoCommand; default: node's spawn and the settings' limits). */
  bmoCommand: CommandOptions;
  /** How a file on this computer is opened (AppOptions.opener), or null: opening is not possible on this server. */
  opener: Opener | null;
  /** AppOptions.localAdmin: this server answers the computer it runs on alone. */
  localAdmin: boolean;
  /** AppOptions.inRepository, or null: no hub. */
  inRepository: ((common: string) => InRepository) | null;
  /** AppOptions.ruleInHub, or null: no hub. */
  ruleInHub: ((person: string | undefined) => boolean) | null;
  /** AppOptions.noCode: this app is a static export's, which reads no code and checks no store beside the model. */
  noCode: boolean;
  /** AppOptions.noLinesExpected; absent: the boxes are looked at. */
  noLinesExpected?: string;
  /** The server's clock in milliseconds (AppOptions.now, else Date.now). */
  now: () => number;
  /** git's `user.name` in the project's folder, or null; read once, on first use. */
  gitName: () => string | null;
  /** The key the browser keeps this project's "seen" notices under (notices.ts `noticeScope`, Wave 34). */
  noticeScope: string;
}

/** Seal values an older dp left plain. A key that cannot be used is logged (its message, never a key) and the server goes on. */
export function sealAtStart(store: CredentialStore): void {
  try {
    store.sealPlain();
  } catch (e) {
    logError(`dP: credentials are not sealed: ${e instanceof Error ? e.message : "unknown problem"}`);
  }
}

export function createContext(root: string, given: AppOptions = {}): Ctx {
  const opts = agentOptions(given);
  const readOnly = opts.readOnly ?? false;
  const project = new Project(root, opts.codeRoot);
  const auth = opts.auth ?? authFor(root, { usersFile: opts.usersFile, readOnly, codeRoot: project.codeRoot, now: opts.now, limits: opts.authLimits }, opts.agent);
  if (auth instanceof AgentAuth !== !!opts.agent) throw new Error("An agent's app and an agent's sign-in go together.");
  if (opts.agent) project.writesOff = AGENT_KEEPS_MAIN;
  /** The app changes no file by itself, and an agent changes none of the stores beside the model either. */
  const quiet = !keepsHouse(opts);
  // A single project's Auth refuses such a file itself; a hub's looks at the hub folder, not at each project's code folder.
  if (opts.auth && project.codeRoot !== null && readableAsCode(project.codeRoot, auth.file)) {
    throw new HttpError(500, "This project cannot be opened: the hub's users file is inside its folder, where dP could show it as code. Someone with access to the server must move that file.");
  }
  const now = opts.now ?? Date.now;
  // Each request selects a model version; handlers read it from here (requests interleave at
  // `await`, so this cannot be a plain variable).
  const selection = new AsyncLocalStorage<Selection>();
  // A change to a draft by a signed-in person who is not its author is recorded in its draft.json (DRF-03): every write of
  // a draft on this server goes through these Drafts (edit, undo, redo, rename, planned code, BMO, the import review, the
  // rebase after a partial apply). Outside a request (no selection) there is no person, and nothing is recorded.
  const drafts = new Drafts(project, gitUserName(project.dir), { changedBy: () => selection.getStore()?.person ?? null, inPart: () => !!selection.getStore()?.sight, now });
  const gitModels = new GitModels(project.dir);
  const gitCodes = new GitCodes(opts.noCode ? null : project);
  const disk = opts.noCode ? new DiskCode(null) : diskCodeOf(project);
  const { codeRoot, codeReal, codeOff } = project;
  const dotPaths = new DotPathList({ projectRoot: project.root, codeRoot, codeReal, codeOff, usersFiles: [auth.file, usersPath(project.root)] });
  const ok = (c: Context) => c.json({ ok: true });
  let credentials = opts.credentials;
  if (!credentials) {
    credentials = new CredentialStore(project.root, { keys: opts.keys, readOnly: quiet });
    if (!quiet) sealAtStart(credentials);
  }
  // The copies that undoing an apply needs (`.dp/trash/`) are kept for a time only, and an apply or a new draft that was cut off leaves nothing.
  if (!quiet) {
    new Recovery(project.root).dropOlderThan(now());
    drafts.copies.dropOlderThan(now());
    removeHalfDrafts(drafts.dir);
  }

  // Nothing that answers a person runs outside a request: every route comes after `selectVersion`. What does (the background work of the
  // server) sees the main model as it is.
  const sel = (): Selection =>
    selection.getStore() ?? {
      src: project,
      ref: "main",
      shownRef: "main",
      title: "Main model",
      cmp: null,
      cmpRef: null,
      cmpTitle: null,
      code: seenCode(project, disk.withDots(dotPaths.rule()), null),
      cmpCode: null,
      planned: [],
      person: null,
      sight: null,
      real: project,
      realCmp: null,
      hidden: NOTHING_HIDDEN,
      cmpHidden: NOTHING_HIDDEN,
    };
  const writable = (): Project => {
    const s = sel().real;
    if (!(s instanceof Project)) throw new HttpError(403, "This version of the model is read-only.");
    return s;
  };
  const editIn: Ctx["editIn"] = (target, view, fn, record = true) => {
    if (view) return editSeen(target, view, fn, record);
    if (sel().sight) throw new HiddenPart();
    return target.edit(fn, record);
  };
  const edit: Ctx["edit"] = (fn, record = true) => {
    const target = writable();
    const { src } = sel();
    return editIn(target, isVisibleModel(src) ? src : null, fn, record);
  };
  const viewOf: Ctx["viewOf"] = (version, ...withThese) => {
    const { sight, src, real } = sel();
    if (!sight) return null;
    return version === real && !withThese.length && isVisibleModel(src) ? src : sight.see(version, ...withThese);
  };
  const sightFor: Ctx["sightFor"] = (person) => {
    const rule = opts.viewAs?.rule ?? ruleOf(person);
    return rule && sightOf(project, rule);
  };

  const draftId = (ref: string) => ref.slice("draft:".length);
  const draftIn: Ctx["draftIn"] = (given) => drafts.named(given, sel().sight);
  /** A version's model, title and code (as it is: `selectVersion` leaves out what the person does not see). */
  const resolve = (ref: string, dots: DotRule, sight: Sight | null, person: string | null): [ModelSource, string, CodeSource] => {
    if (ref === "main") return [project, "Main model", disk.withDots(dots)];
    if (ref.startsWith("draft:")) {
      const id = draftId(ref);
      return [drafts.get(id), `Draft: ${drafts.info(id, sight, person).title}`, drafts.code(id, dots)];
    }
    if (ref.startsWith("ref:")) {
      const name = ref.slice("ref:".length);
      const snap = gitModels.at(name);
      return [snap, `Git: ${name} (${snap.sha.slice(0, 7)})${snap.present ? "" : ", no model"}`, gitCodes.of(name, dots)];
    }
    throw new HttpError(422, `Unknown model version "${ref}".`);
  };
  const resolveCompare = (ref: string, against: string, dots: DotRule, sight: Sight | null, person: string | null): [ModelSource, string, CodeSource] => {
    if (against === "base") {
      if (!ref.startsWith("draft:")) throw new HttpError(422, "Only a draft has a base to compare with.");
      // A draft's planned code edits are compared with the code folder as it is now.
      return [drafts.base(draftId(ref)), "Main model when the draft was made", disk.withDots(dots)];
    }
    // A draft measured against main as it is now (not as it was when the draft was made).
    if (against === "main" && ref.startsWith("draft:")) return [project, "Main model as it is now", disk.withDots(dots)];
    return resolve(against, dots, sight, person);
  };
  /**
   * How a request reads a version. What dp says of one that it cannot read can name anything in its files, and where they are, so a person
   * with a rule is told only that. A draft or a commit that is not there, or a word that names no version, comes from the request itself.
   */
  const readerFor =
    (sight: Sight | null) =>
    <T>(read: () => T): T => {
      try {
        return read();
      } catch (e) {
        if (!sight || e instanceof HttpError || e instanceof NotFound || (e instanceof GitError && !(e instanceof UnreadableModel))) throw e;
        throw new HttpError(422, CANNOT_FILTER);
      }
    };
  /** The copy of main that a draft was made from, for a person with a rule: what was hidden in it is hidden in the draft. One that cannot be read says nothing of that, so the draft is not shown then. */
  const baseFor = (ref: string | null): ModelSource | null => {
    if (!ref?.startsWith("draft:")) return null;
    try {
      return drafts.base(draftId(ref));
    } catch (e) {
      if (e instanceof NotFound) throw new HttpError(422, CANNOT_FILTER);
      throw e;
    }
  };

  const who = (c: Context): Who => c.get("dpWho") ?? signedOutWho(readOnly);
  // Runs after the sign-in and the project access check (app.ts), so `who` is the person as this project sees them.
  const selectVersion: MiddlewareHandler = async (c, next) => {
    // Those paths answer without a session and say nothing about the model; for every other one a role that was not looked up throws below.
    const open = OPEN_PATHS.has(c.req.path);
    // With sign-in on they do not look at the version either: whether there is a draft with this ID is not for everyone to know.
    const header = (name: string): string | null => (open && who(c).loginRequired ? null : c.req.header(name)?.trim() || null);
    const dots = dotPaths.rule();
    const sight = open ? null : sightFor(who(c));
    const person = personOf(who(c));
    // The one place where what the person calls a draft becomes the ID it has on disk: before anything reads it.
    const onDisk = (ref: string): string => (ref.startsWith("draft:") ? `draft:${drafts.named(draftId(ref), sight, person)}` : ref);
    const read = readerFor(sight);
    // Main says what is hidden, whatever version is shown.
    if (sight) read(() => project.reloadIfChanged());
    const ref = onDisk(header("x-dp-model") ?? "main");
    const [s, title, code] = read(() => resolve(ref, dots, sight, person));
    // Signing in needs no model, and a file that dp cannot read is explained to whoever may read it, by the first request after that.
    if (!open) read(() => s.reloadIfChanged());
    const compared = header("x-dp-compare");
    const against = compared === null ? null : onDisk(compared);
    const [cmp, cmpTitle, cmpCode] = against ? read(() => resolveCompare(ref, against, dots, sight, person)) : [null, null, null];
    if (cmp) read(() => cmp.reloadIfChanged());
    // Both drafts' files: a file that only the other one plans, and that no component maps, is a difference too.
    const inDrafts = [ref, against].filter((r) => r?.startsWith("draft:")).map((r) => draftId(r!));
    const planned = [...new Set(inDrafts.flatMap((id) => [...drafts.codePlan(id).files().keys()]))];
    const shownRef = drafts.refFor(ref, sight, person);
    const cmpRef = against && drafts.refFor(against, sight, person);
    const shared = { ref, shownRef, title, cmpRef, cmpTitle, person, sight, real: s, realCmp: cmp };
    if (!sight) {
      const seen = (source: CodeSource): CodeSource => seenCode(project, source, null);
      const all = { src: s, cmp, code: seen(code), cmpCode: cmpCode && seen(cmpCode), planned, hidden: NOTHING_HIDDEN, cmpHidden: NOTHING_HIDDEN };
      return selection.run({ ...shared, ...all }, next);
    }
    // What is hidden in one of the two versions is hidden in both, and what was hidden in the copy of main that a draft came from is hidden in the draft.
    const bases = read(() => [baseFor(ref), baseFor(against)]);
    const src = sight.see(s, cmp, ...bases);
    const seenCmp = cmp && sight.see(cmp, s, ...bases);
    const seen = seenCode(project, code, () => hiddenOf(src));
    const closed = closedIn(seen)!;
    const partial: Selection = {
      ...shared,
      ...(opts.viewAs ? { marks: opts.viewAs.marks } : {}),
      src,
      cmp: seenCmp,
      code: seen,
      cmpCode: cmpCode && seenCode(project, cmpCode, () => hiddenOf(seenCmp)),
      get planned() {
        return planned.filter((rel) => !closed(rel));
      },
      get hidden() {
        return hiddenOf(src);
      },
      get cmpHidden() {
        return hiddenOf(seenCmp);
      },
    };
    await selection.run(partial, next);
  };

  const opener = opts.opener ?? null;
  const served = { projectId: opts.projectId ?? null, localAdmin: opts.localAdmin ?? false };
  const access = (c: Context): Access => {
    const w = who(c);
    const { ref, sight } = sel();
    const authorOf = (id: string) => {
      try {
        return drafts.info(id).author ?? null;
      } catch {
        return null;
      }
    };
    return {
      me: w.user,
      agent: !!w.agent,
      loginRequired: w.loginRequired,
      can: permissions(w, ref, ref.startsWith("draft:") ? authorOf(draftId(ref)) : null, { openLocal: canOpenHere(opener, c), exportHere: !sight && canExportHere(served, c) }),
      permissions: heldPermissions(w),
      defaultLens: defaultLensFor(w),
      canDiscard: (d) => permissions(w, `draft:${d.id}`, d.author ?? null).discardDraft,
      canEdit: (d) => permissions(w, `draft:${d.id}`, d.author ?? null).editThis,
      codePath: !opts.projectId || decide("hub.admin", w, "main") === null,
    };
  };

  const traces = new TraceStore(opts.tracesDir ? path.resolve(opts.tracesDir) : path.join(project.root, "traces"));
  const comments = new CommentStore(commentsPath(project.root), { now: opts.now, readOnly: quiet });
  const attachments = new AttachmentStore(attachmentsPath(project.root), { now: opts.now, readOnly: quiet });
  const reference = new ReferenceStore(referencePath(project.root), "project", { readOnly: quiet });
  const refSources = (): RefSources => {
    project.reloadIfChanged();
    return { project, drafts, comments, reference, nameOf: targetNamesIn(project.workspace) };
  };
  let gitNameCache: string | null | undefined;
  const gitName = (): string | null => (gitNameCache === undefined ? (gitNameCache = gitUserName(project.dir)) : gitNameCache);
  /** The name on an attachment: never the request's, and cleaned as every name on an attachment is (util.ts `cleanAttacher`). */
  const attacherOf = (c: Context): string => cleanAttacher(personOf(who(c)) ?? gitName());
  return {
    readOnly,
    auth,
    who,
    access,
    project,
    drafts,
    gitModels,
    gitCodes,
    disk,
    dotPaths,
    ok,
    sel,
    writable,
    edit,
    editIn,
    viewOf,
    sightFor,
    draftId,
    draftIn,
    selectVersion,
    traces,
    testing: new TestSession({
      root: project.root,
      workspace: () => project.workspace,
      allowHosts: opts.targetAllowHosts ?? [],
      unavailable: opts.testingOff ?? null,
      signIn: () => auth.loginRequired,
      now: opts.now,
    }),
    comments,
    attachments,
    referencedHashes: () => keptHashes(refSources(), { history: true }),
    refSources,
    needAttach: (c) => {
      const why = decide("attach", who(c), sel().ref);
      if (why) throw new HttpError(403, why);
    },
    attachOptions: (c) => ({ by: attacherOf(c), at: new Date(now()).toISOString(), lookup: (hash) => attachments.info(hash) }),
    checklist: new ChecklistStore(checklistPath(project.root), { now: opts.now, readOnly: quiet }),
    reference,
    hubReference: opts.hubReferenceDir ? new ReferenceStore(opts.hubReferenceDir, "hub", { readOnly: true }) : null,
    // An agent adds nothing from the catalog, and what it may see there is another project's to say.
    catalog: opts.agent ? () => null : (opts.catalog ?? (() => null)),
    credentials,
    fetch: opts.fetch ?? ((url, init) => fetch(url, init)),
    projectId: served.projectId,
    bmoBackend: opts.bmoBackend ?? null,
    bmoCommand: opts.bmoCommand ?? {},
    opener,
    localAdmin: served.localAdmin,
    inRepository: opts.inRepository ?? null,
    ruleInHub: opts.ruleInHub ?? null,
    noCode: !!opts.noCode,
    noLinesExpected: opts.noLinesExpected,
    now,
    gitName,
    noticeScope: noticeScope(project.root),
  };
}

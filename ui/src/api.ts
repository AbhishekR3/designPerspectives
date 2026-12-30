import { encodePart } from "./common/encodePart";
import { notify } from "./common/notify";
import { plainPermissions } from "./common/permissionText";
import { forgetAnswer, inSnapshot, isExport, snapshotAnswer } from "./exportMode";
import { FIND_KIND_MAX, FIND_MAX } from "./types";
import type { RulesChange } from "../../src/shared/rules";
import type { CodeFolderBody } from "./common/projectSettingsText";
import type { NewProjectBody } from "./startChoice";
import type {
  ExportAsk,
  ExportedFile,
  ExportFileAsk,
  ExportMade,
  AttachmentChange,
  AttachmentsAnswer,
  CodeFile,
  CodeSearchResult,
  CommitAnswer,
  CommitInput,
  CommitState,
  GitPrograms,
  KeyCodeResponse,
  OpenTypes,
  DotPaths,
  AttachmentUsage,
  RemoveUnusedAnswer,
  UploadAnswer,
  CatalogEntry,
  CredentialBackupAnswer,
  CredentialList,
  CredentialRestoreAnswer,
  CredentialTestAnswer,
  Decision,
  DecisionComplianceResponse,
  DecisionHistory,
  DecisionInput,
  DecisionStatus,
  HistoryList,
  PushAcceptInput,
  PushAnswer,
  PushLook,
  PushState,
  HomeDiagrams,
  HomeNotices,
  HomeSummary,
  HubFoldersAnswer,
  HubInfo,
  HubProjectSettings,
  NewProjectAnswer,
  NoticeList,
  ProjectRemovalAnswer,
  ProjectRemovalPreview,
  OneTimePasswordAnswer,
  PeopleList,
  Person,
  RoleDef,
  RolesAnswer,
  RolesInfo,
  RolesPending,
  SharedUsage,
} from "./types";
import type {
  AcceptAllResult,
  ReferenceEntry,
  ReferenceEntryInput,
  ReferenceListResponse,
  AgentChangesResponse,
  PutBackResponse,
  TakeOutResponse,
  AppState,
  ApplyPreviewResponse,
  ApplyResponse,
  ApplyFollowUp,
  DeprecatedChange,
  RebaseChoice,
  RebasePreview,
  RebaseResponse,
  UndoResponse,
  BmoClaude,
  BmoCommandResult,
  BmoConversation,
  BmoConversationDeleted,
  BmoConversationList,
  BmoPreview,
  BmoNotSecretEntry,
  BmoNotSecretList,
  BmoRouteTest,
  BmoRuntime,
  BmoRunResult,
  BmoSettingsData,
  BmoStatus,
  BmoTalk,
  BmoTalkChange,
  BmoTaskId,
  ContextResponse,
  FindKind,
  FindResponse,
  FindResponseNoFiles,
  HelpNewsResponse,
  HelpSearchResponse,
  HandoffOffer,
  ImportCardsResult,
  ImportCheck,
  NotesResponse,
  Sticky,
  ImportDraftResult,
  ImportExample,
  ImportOverview,
  ImportReviewResponse,
  InterviewBuildResult,
  InterviewFilesAnswer,
  InterviewResponse,
  InterviewSave,
  InterviewSaveResult,
  ReviewActionResult,
  ScanLevel,
  ChecklistItem,
  ChecklistKind,
  CharacteristicDef,
  CharacteristicsResponse,
  ChecklistResponse,
  ChecklistStatus,
  CommentKind,
  CommentAnchor,
  CommentList,
  CommentTarget,
  CommentThread,
  DesignReviewChoices,
  DesignReviewCommentResponse,
  DesignReviewRequest,
  DesignReviewResponse,
  BacktrackResult,
  ObservedTrace,
  TraceList,
  ChangeSet,
  ChangesResponse,
  ContractsResponse,
  DigestBuildRequest,
  DigestBuildResult,
  DigestResponse,
  DigestSummaryRequest,
  DigestsResponse,
  FindingsResponse,
  MetricsResponse,
  ScanMetricsResponse,
  CodingPlan,
  Conflict,
  Diagram,
  EdgeLayout,
  MeResponse,
  Pt,
  SessionUser,
  Style,
  Breakpoint,
  CallMessage,
  InterceptPoint,
  ReleaseAction,
  TestCallDetail,
  TestingOptions,
  TestingState,
  Watch,
} from "./types";

/** The code file shape is shared with the server (src/shared/types.ts). */
export type { CodeFile } from "./types";

/** Where backtracking starts: a connector stage (0 = the data entering it) or a flow step (from 1). */
export type BacktrackQuery = { connector: string; stage: number } | { flow: string; step: number };

/** The model version every request works on ("main" or "draft:<id>") and the one it is
 *  compared with ("base", "main", or null), sent as headers. */
const context: { model: string; compare: string | null } = { model: "main", compare: null };
export function setContext(model: string, compare: string | null): void {
  context.model = model;
  context.compare = compare;
}

/** The model version requests ask for now. It changes before the state of a new version has arrived. */
export const requestedModel = (): string => context.model;
/** The version requests compare with now (null: none). */
export const requestedCompare = (): string | null => context.compare;

/** The hub project every project request goes to (header X-DP-Project); null when the server serves one project. */
let project: string | null = null;
export function setProject(id: string | null): void {
  project = id;
}

/** The version and the hub project a change was made in, for one that waits for others: by its turn another may be on screen. */
export interface MadeIn {
  model: string;
  project: string | null;
}
/** A change made now, in this version of the project shown. */
export const madeIn = (model: string): MadeIn => ({ model, project });

/** What a prompt for the person's own agent is about. */
export interface HandoffPart {
  task: "import-level" | "describe-to-model" | "suggest-labels";
  level?: "c1" | "c2" | "c3";
  container?: string;
}

/** An error from the server; `conflicts` is set when applying or updating a draft was refused (`rebase`: the rows of the update); `data` is the whole JSON answer (import and BMO refusals carry `errors`, `pasteBack`, `unmet`). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly conflicts: Conflict[] = [],
    readonly data: Record<string, unknown> | null = null,
  ) {
    super(plainPermissions(message));
  }
  /** Why dp refused, where the server names it (`CommitRefusal` for the commit routes). */
  get code(): string | null {
    return typeof this.data?.code === "string" ? this.data.code : null;
  }
  get rebase(): RebasePreview | null {
    return (this.data?.rebase as RebasePreview | undefined) ?? null;
  }
}

/** What was asked for was about another state of the draft (or of main) than it has now: nothing was changed (`DraftStaleFailure`). */
export const isStale = (e: unknown): boolean => e instanceof ApiError && e.status === 409 && e.data?.stale === true;

/** The answer did not come, or it is not dp's: what was asked for may be done all the same. */
export const mayBeDone = (e: unknown): boolean => !(e instanceof ApiError) || (e.status >= 500 && e.code === null);

/** The text the sign-in page shows when a session ended while the app was open. */
export const SESSION_ENDED = "Your session ended. Sign in again.";

/**
 * Two server answers are handled here, in one place, for every call:
 * - 401 (no session: it expired, or the server restarted): the app goes back to the sign-in page, and the
 *   errors of the calls that failed with it are not shown (`notify.suspend`);
 * - 403 on a change (the role or the version no longer allows it, e.g. the role changed while the page was
 *   open): the caller shows the server's message as usual, and the app reloads its state so the controls match.
 */
const handlers: { sessionEnded: (() => void) | null; forbidden: (() => void) | null; comparedMissing: (() => void) | null } = {
  sessionEnded: null,
  forbidden: null,
  comparedMissing: null,
};
export function onSessionEnded(fn: (() => void) | null): void {
  handlers.sessionEnded = fn;
}
export function onForbidden(fn: (() => void) | null): void {
  handlers.forbidden = fn;
}

/** A request that compares with a draft answered 404: the draft may be gone (discarded or applied), and then every request will. */
export function onComparedMissing(fn: (() => void) | null): void {
  handlers.comparedMissing = fn;
}

/** The query of the notices routes (Wave 34): only the set parameters. */
function noticeQuery(since: string | null, me: string | null): string {
  const q = new URLSearchParams();
  if (since) q.set("since", since);
  if (me) q.set("me", me);
  const t = q.toString();
  return t ? `?${t}` : "";
}

/** Why an export gives no answer for a path: it was made without it, or it has it and the copy is damaged (a data file lost, a mail that was cut). */
const noAnswer = (path: string): ApiError => (inSnapshot(path) ? new ApiError("This copy is damaged or not complete. Ask for a new one.", 500) : new ApiError("Not in this snapshot", 404));

/** A static export answers reads from its snapshot and refuses everything else, without a request. */
async function exportRequest<T>(method: string, path: string, opts: { main?: boolean; hubLevel?: boolean }): Promise<T> {
  if (method !== "GET") throw new ApiError("This is a read-only snapshot: nothing can be changed here.", 405);
  if (path.startsWith("/code/")) throw new ApiError("Code files are not part of this snapshot.", 404);
  if (!opts.hubLevel && !opts.main && (context.model !== "main" || context.compare)) throw new ApiError("Not in this snapshot", 404);
  try {
    return structuredClone(await snapshotAnswer(path)) as T;
  } catch {
    throw noAnswer(path);
  }
}

let onTheirWay = 0;
/** Whether something was sent, a change or a file, that the server has not answered yet: the page is not loaded again meanwhile. */
export const changesOnTheirWay = (): boolean => onTheirWay > 0;
let soFar = 0;
/** How many changes this page has asked for so far, each counted as it is sent: what was worked out before one of them can be out of date. */
export const changesSoFar = (): number => soFar;

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  opts: { auth?: boolean; project?: string | null; main?: boolean; hubLevel?: boolean; at?: MadeIn; signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<T> {
  if (isExport()) return exportRequest<T>(method, path, opts);
  // `at`: a change that goes to the version and project it was made in, whatever is shown by now.
  // `main`: a call about a project's main model (testing, the catalog page), whatever version is shown.
  // `hubLevel`: a call about the server, not a model: it carries no version headers, whatever version is shown.
  const headers: Record<string, string> = {};
  if (!opts.hubLevel) {
    headers["X-DP-Model"] = opts.main ? "main" : (opts.at?.model ?? context.model);
    // Only what is read can be compared. A change does not carry it, so it is not refused when the compared draft is gone.
    if (method === "GET" && context.compare && !opts.main && !opts.at) headers["X-DP-Compare"] = context.compare;
  }
  const pr = opts.at ? opts.at.project : opts.project === undefined ? project : opts.project;
  if (pr) headers["X-DP-Project"] = pr;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  Object.assign(headers, opts.headers);
  const sends = method !== "GET";
  if (sends) onTheirWay++;
  // An export changes nothing. A diagram that dp lays out by itself when it is opened does: its places are in the export too.
  if (sends && path !== "/export") soFar++;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: opts.signal,
  }).finally(() => sends && onTheirWay--);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    let conflicts: Conflict[] = [];
    let extra: Record<string, unknown> | null = null;
    try {
      const data = await res.json();
      if (typeof data.detail === "string") detail = data.detail;
      else if (data.detail) detail = JSON.stringify(data.detail);
      if (Array.isArray(data.conflicts)) conflicts = data.conflicts;
      if (data && typeof data === "object") extra = data;
    } catch {
      /* keep status text */
    }
    if (res.status === 404 && headers["X-DP-Compare"]?.startsWith("draft:")) handlers.comparedMissing?.();
    // Sign-in calls answer 401 themselves ("Wrong name or password"): they are not an ended session.
    if (res.status === 401 && !opts.auth) {
      notify.suspend(true);
      handlers.sessionEnded?.();
    } else if (res.status === 403 && method !== "GET") handlers.forbidden?.();
    throw new ApiError(detail, res.status, conflicts, extra);
  }
  return res.json() as Promise<T>;
}

const enc = encodePart;

/** The headers of a call for a stored file: the model version and the hub project. A file is never compared (see `request`). */
function fileHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "X-DP-Model": context.model };
  if (project) headers["X-DP-Project"] = project;
  return headers;
}

/** An error answer of a call that is not JSON-in, JSON-out (an upload, a file): the same handling as `request`. */
async function failure(res: Response, method: string): Promise<ApiError> {
  let detail = `${res.status} ${res.statusText}`;
  try {
    const data = await res.json();
    if (typeof data.detail === "string") detail = data.detail;
  } catch {
    /* keep status text */
  }
  if (res.status === 401) {
    notify.suspend(true);
    handlers.sessionEnded?.();
  } else if (res.status === 403 && method !== "GET") handlers.forbidden?.();
  return new ApiError(detail, res.status);
}

/** Store a file (Wave 16a): the bytes as the body, the name URL-encoded in a header. The server decides what is accepted. */
async function uploadAttachment(file: Blob, name: string): Promise<UploadAnswer> {
  if (isExport()) throw new ApiError("This is a read-only snapshot: nothing can be changed here.", 405);
  onTheirWay++;
  try {
    const res = await fetch("/api/attachments", {
      method: "POST",
      body: file,
      headers: { ...fileHeaders(), "Content-Type": "application/octet-stream", "X-DP-Upload": "1", "X-DP-Name": enc(name) },
    });
    if (!res.ok) throw await failure(res, "POST");
    return (await res.json()) as UploadAnswer;
  } finally {
    onTheirWay--;
  }
}

/** The export that `made.hash` names, as a file (PRO-18): dp gives it once. A page can be tens of MB, so it comes as it is, not as JSON. */
async function exportFile(body: ExportFileAsk, signal: AbortSignal): Promise<Blob> {
  if (isExport()) throw new ApiError("This is a read-only snapshot: nothing can be changed here.", 405);
  const res = await fetch("/api/export/file", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { ...fileHeaders(), "X-DP-Model": "main", "Content-Type": "application/json", "X-DP-Local": "1" },
    signal,
  });
  if (!res.ok) throw await failure(res, "POST");
  return res.blob();
}

/** A stored file of an export, from the snapshot (`--with attachments`). Decoded here: the page's policy refuses a fetch of a data: address. */
async function exportedBlob(hash: string): Promise<Blob> {
  const path = `/attachments/${hash}`;
  if (!inSnapshot(path)) throw noAnswer(path);
  try {
    const file = (await snapshotAnswer(path)) as ExportedFile;
    const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    forgetAnswer(path);
    return new Blob([bytes], { type: file.mime });
  } catch {
    throw noAnswer(path);
  }
}

/** A stored file's bytes, with the type the server worked out. In an export nothing is fetched. */
async function attachmentBlob(hash: string): Promise<Blob> {
  if (isExport()) return exportedBlob(hash);
  const res = await fetch(`/api/attachments/${enc(hash)}`, { headers: fileHeaders() });
  if (!res.ok) throw await failure(res, "GET");
  return res.blob();
}

/** A BMO call that is about main whatever version is shown: suggestions for the guided import, and a round of a talk. */
const aboutMain = (body: { task: BmoTaskId; into?: "cards" }): boolean => !!body.into || body.task === "talk";

export const api = {
  me: () => request<MeResponse>("GET", "/me", undefined, { auth: true }),
  login: (name: string, password: string) => request<{ user: SessionUser }>("POST", "/login", { name, password }, { auth: true }),
  logout: () => request<{ ok: boolean }>("POST", "/logout", undefined, { auth: true }),
  state: () => request<AppState>("GET", "/state"),
  diagram: (key: string) => request<Diagram>("GET", `/diagrams/${enc(key)}`),
  positions: (key: string, positions: Record<string, { x: number; y: number }>, auto = false) => request("PUT", `/diagrams/${enc(key)}/positions${auto ? "?auto=true" : ""}`, { positions }),
  /** Places and sizes of boxes in one edit (a resize that also moves the box). */
  placeAndSize: (key: string, positions: Record<string, Pt>, sizes: Record<string, { w: number; h: number }>) => request("PUT", `/diagrams/${enc(key)}/positions`, { positions, sizes }),
  notes: () => request<NotesResponse>("GET", "/notes"),
  addSticky: (key: string, sticky: { text: string; x: number; y: number; on?: string }) => request<{ id: string }>("POST", `/diagrams/${enc(key)}/stickies`, sticky),
  updateSticky: (key: string, id: string, patch: { text?: string; x?: number; y?: number; on?: string | null }) => request<Sticky>("PATCH", `/diagrams/${enc(key)}/stickies/${enc(id)}`, patch),
  deleteSticky: (key: string, id: string) => request<{ ok: boolean }>("DELETE", `/diagrams/${enc(key)}/stickies/${enc(id)}`),
  layout: (
    key: string,
    patch: {
      /** The diagram's default line shape; null goes back to rounded right angles. */
      lineShape?: NonNullable<EdgeLayout["routing"]> | null;
      /** Technology on the diagram's lines: false hides it, null goes back to shown (the key is removed). */
      lineTechnology?: false | null;
      sizes?: Record<string, { w: number; h: number } | null>;
      edges?: Record<string, EdgeLayout | null>;
      positions?: Record<string, Pt | null>;
    },
    /** A detail of the edit just made (not a separate undo step). */
    auto = false,
  ) => request("PUT", `/diagrams/${enc(key)}/layout${auto ? "?auto=true" : ""}`, patch),
  /** Pin a diagram or a flow for everybody in the version shown, or take the pin out (HUB-03). */
  pin: (key: string, pinned: boolean) => request("PUT", `/diagrams/${enc(key)}/pin`, { pinned }),
  styles: (updates: { target: string; patch: Record<string, unknown> | null }[]) => request("POST", "/styles", { updates }),
  style: (target: string, style: Style | null) => request("PUT", `/styles/${target.split("/").map(enc).join("/")}`, style),
  /** Copy an element; with `place`, put the copy at that point of a diagram (one undo step). */
  duplicate: (id: string, place?: { diagramKey: string; position: Pt }) => request<{ id: string }>("POST", `/elements/${enc(id)}/duplicate`, place),
  undo: (at: MadeIn) => request<UndoResponse>("POST", "/undo", undefined, { at }),
  redo: (at: MadeIn) => request<UndoResponse>("POST", "/redo", undefined, { at }),
  codeTree: (path = "") => request<{ entries: { name: string; path: string; type: "dir" | "file" }[] }>("GET", `/code/tree?path=${enc(path)}`),
  /** The files behind an element's code paths (folders expanded). */
  codeFiles: (owner: string) => request<{ files: string[] }>("GET", `/code/files?owner=${enc(owner)}`),
  codeFile: (path: string) => request<CodeFile>("GET", `/code/file?path=${enc(path)}`),
  /** An element's key code checked against the version shown, with dp's hints (Wave 5a). */
  /** An element's key code checked; `hints` also asks for dp's suggestions, which read the element's code (never on a click). */
  codeKey: (owner: string, o: { hints?: boolean } = {}) => request<KeyCodeResponse>("GET", `/code/key?owner=${enc(owner)}${o.hints ? "&hints=1" : ""}`),
  /** The files of the code that hold a name; `scope` (an element id) keeps the search inside its code paths. */
  codeSearch: (q: { q: string; scope?: string; limit?: number }) =>
    request<CodeSearchResult>("GET", `/code/search?q=${enc(q.q)}${q.scope ? `&scope=${enc(q.scope)}` : ""}${q.limit ? `&limit=${q.limit}` : ""}`),
  /** Plan a new file in the draft; with `mapTo` (an element or relationship id) its path is added to that object's code paths in the same step. */
  newCodeFile: (path: string, content = "", mapTo?: string) => request<{ path: string }>("POST", "/code/file", { path, content, ...(mapTo ? { mapTo } : {}) }),
  deleteCodeFile: (path: string) => request("DELETE", `/code/file?path=${enc(path)}`),
  revertCodeFile: (path: string) => request("POST", "/code/revert", { path }),
  saveCodeFile: (path: string, content: string, mtime: number) => request<{ path: string; mtime: number }>("PUT", "/code/file", { path, content, mtime }),
  workspace: (patch: object) => request("PATCH", "/workspace", patch),
  /** With `connectTo` / `connectFrom` (an element id) the new element and its relationship are one edit. */
  createElement: (body: object) => request<{ id: string; relationshipId?: string }>("POST", "/elements", body),
  /** `reslug` (with a rename): the first rename of a new element also makes its ID from the new name; the answer has the ID, which may be new. */
  updateElement: (id: string, patch: object, at?: MadeIn) => request<{ ok: boolean; id: string }>("PATCH", `/elements/${enc(id)}`, patch, { at }),
  deleteElement: (id: string) => request("DELETE", `/elements/${enc(id)}`),
  /** Change several elements as one undo step (one patch each, as in `updateElement`); an error on any of them changes none. */
  updateElements: (updates: { id: string; patch: object }[]) => request<{ ok: boolean; updated: string[] }>("POST", "/elements/update", { updates }),
  /** Delete several elements as one undo step. */
  deleteElements: (ids: string[]) => request<{ deleted: string[] }>("POST", "/elements/delete", { ids }),
  /** Move a container to another software system, or a component to another container. */
  moveElement: (id: string, parentId: string) => request<{ ok: boolean; id: string; parentId: string }>("POST", `/elements/${enc(id)}/move`, { parentId }),
  createRelationship: (body: object) => request<{ id: string }>("POST", "/relationships", body),
  updateRelationship: (id: string, patch: object) => request("PATCH", `/relationships/${enc(id)}`, patch),
  traces: (limit = 30) => request<TraceList>("GET", `/traces?limit=${limit}`),
  trace: (id: string, ui: string | null) => request<ObservedTrace>("GET", `/traces/${enc(id)}${ui ? `?ui=${enc(ui)}` : ""}`),
  // System testing mode (RUN-06): always about the main model.
  testing: (signal?: AbortSignal) => request<TestingState>("GET", "/testing", undefined, { main: true, signal }),
  testingEvents: (since: number, signal?: AbortSignal) => request<TestingState>("GET", `/testing/events?since=${since}&wait=25`, undefined, { main: true, signal }),
  testingCall: (id: string) => request<TestCallDetail>("GET", `/testing/calls/${enc(id)}`, undefined, { main: true }),
  openPoint: (relationshipId: string, stageId?: string) => request<InterceptPoint>("POST", "/testing/points", { relationshipId, ...(stageId ? { stageId } : {}) }, { main: true }),
  startSavedPoints: () => request<{ failed: string[] }>("POST", "/testing/points", { saved: true }, { main: true }),
  closePoint: (id: string) => request("DELETE", `/testing/points/${enc(id)}`, undefined, { main: true }),
  setBreakpoints: (breakpoints: Breakpoint[]) => request("PUT", "/testing/breakpoints", { breakpoints }, { main: true }),
  setWatches: (watches: Watch[]) => request("PUT", "/testing/watches", { watches }, { main: true }),
  setTestingOptions: (options: Partial<TestingOptions>) => request("PUT", "/testing/options", options, { main: true }),
  testingStep: (on = true) => request("POST", "/testing/step", { on }, { main: true }),
  releaseCall: (id: string, action: ReleaseAction) => request("POST", `/testing/calls/${enc(id)}/release`, action, { main: true }),
  releaseAll: () => request("POST", "/testing/release-all", {}, { main: true }),
  resendCall: (id: string, req?: Partial<CallMessage>) => request<{ id: string }>("POST", `/testing/calls/${enc(id)}/resend`, req ? { request: req } : {}, { main: true }),
  /** `discard`: also when an answer of BMO to a call waits unread (the server answers 409 `unread` without it). */
  clearCalls: (discard?: boolean) => request("DELETE", `/testing/calls${discard ? "?discard=1" : ""}`, undefined, { main: true }),
  backtrack: (q: BacktrackQuery, days: number) =>
    request<BacktrackResult>(
      "GET",
      `/backtrack?${new URLSearchParams("connector" in q ? { connector: q.connector, stage: String(q.stage), days: String(days) } : { flow: q.flow, step: String(q.step), days: String(days) })}`,
    ),
  uploadAttachment,
  attachmentBlob,
  /** Open a file a local reference names, in its app on this computer (the path exactly as stored). */
  openLocal: (path: string) => request<{ ok: true }>("POST", "/open-local", { path }, { headers: { "X-DP-Open": "1" } }),
  /** Open a code file (path relative to the code root) in this computer's text editor. */
  openCodeLocal: (path: string) => request<{ ok: true }>("POST", "/code/open-local", { path }, { headers: { "X-DP-Open": "1" } }),
  /** The dot files dp may read in one project (`project`: the hub's project id, null outside a hub). */
  dotPaths: (project: string | null) => request<DotPaths>("GET", "/code/dot-paths", undefined, { project, main: true }),
  saveDotPaths: (added: string[], project: string | null) => request<DotPaths>("PUT", "/code/dot-paths", { added }, { project, main: true }),
  openTypes: () => request<OpenTypes>("GET", "/attachments/open-types", undefined, { main: true }),
  saveOpenTypes: (added: string[]) => request<OpenTypes>("PUT", "/attachments/open-types", { added }, { main: true }),
  /** Make the export as one file, and say what is in it. It can take minutes; `signal` ends it. The model version is in `ask`, whatever is on screen. */
  exportMake: (ask: ExportAsk, signal: AbortSignal) => request<ExportMade>("POST", "/export", ask, { main: true, signal, headers: { "X-DP-Local": "1" } }),
  exportFile,
  attachmentUsage: () => request<AttachmentUsage>("GET", "/attachments", undefined, { main: true }),
  removeUnusedAttachments: () => request<RemoveUnusedAnswer>("POST", "/attachments/remove-unused", {}, { main: true }),
  setAttachments: (target: { type: "element" | "relationship" | "diagram"; id: string }, change: AttachmentChange) =>
    request<AttachmentsAnswer>("POST", `/${target.type === "element" ? "elements" : target.type === "relationship" ? "relationships" : "diagrams"}/${enc(target.id)}/attachments`, change),
  comments: () => request<CommentList>("GET", "/comments"),
  addComment: (body: { kind: CommentKind; target: CommentTarget; diagram: string | null; position?: Pt; anchor?: CommentAnchor; text: string; author?: string; attachments?: AttachmentChange }) =>
    request<CommentThread>("POST", "/comments", body),
  replyToComment: (id: string, text: string, author?: string, attachments?: AttachmentChange) =>
    request<CommentThread>("POST", `/comments/${enc(id)}/replies`, { text, ...(author ? { author } : {}), ...(attachments ? { attachments } : {}) }),
  updateComment: (
    id: string,
    patch: { status?: "open" | "resolved"; text?: string; kind?: CommentKind; position?: Pt | null; anchor?: CommentAnchor | null; author?: string; attachments?: AttachmentChange },
  ) => request<CommentThread>("PATCH", `/comments/${enc(id)}`, patch),
  deleteComment: (id: string) => request("DELETE", `/comments/${enc(id)}`),
  /** The findings of the version shown (MOD-19); an acknowledgement is a change of that version. */
  findings: () => request<FindingsResponse>("GET", "/findings"),
  findingAcknowledge: (finding: string, reason: string) => request<FindingsResponse>("POST", "/findings/acknowledge", { finding, reason }),
  findingClear: (finding: string) => request<FindingsResponse>("POST", "/findings/clear", { finding }),
  /** The contracts of the version shown (Wave 13), and marking what one of them says as checked, a change of that version. */
  contracts: () => request<ContractsResponse>("GET", "/contracts"),
  contractsChecked: (relationshipId: string, items: { id: string; hash: string | null }[]) => request<ContractsResponse>("POST", "/contracts/checked", { relationshipId, items }),
  /** Switch presets and rules of the version shown on or off, and set their severity and limits (MOD-20). What is not named stays; null: back to dp's own. */
  changeRules: (change: RulesChange) => request("PATCH", "/rules-settings", change),
  /** The characteristics table of the version shown (MOD-14): the whole model. */
  characteristics: () => request<CharacteristicsResponse>("GET", "/characteristics"),
  /** Model metrics of the version shown (COD-12), and the figures from the last code scan. */
  metrics: () => request<MetricsResponse>("GET", "/metrics"),
  metricsScan: () => request<ScanMetricsResponse>("GET", "/metrics/scan"),
  checklist: () => request<ChecklistResponse>("GET", "/checklist"),
  /** `source` "bmo": a task whose text is BMO's, which never counts as typed by a person. */
  checklistAdd: (body: { text: string; kind?: ChecklistKind; section?: string; target?: CommentTarget; source?: "bmo" }) => request<ChecklistItem>("POST", "/checklist", body),
  checklistStarter: (id: string) => request<ChecklistResponse>("POST", `/checklist/starters/${enc(id)}`, {}),
  /** `verdict`: on a row of a design review only (null takes the answer back). */
  checklistPatch: (
    id: string,
    patch: { text?: string; kind?: ChecklistKind; section?: string; status?: ChecklistStatus; answer?: string; target?: CommentTarget | null; verdict?: string | null },
    at?: MadeIn,
  ) => request<ChecklistItem>("PATCH", `/checklist/${enc(id)}`, patch, { at }),
  checklistDelete: (id: string) => request("DELETE", `/checklist/${enc(id)}`),
  checklistClear: (status: "done" | "skipped") => request<ChecklistResponse>("POST", "/checklist/clear", { status }),
  // Design reviews (REC-05, Wave 31): their rows are items of the checklist. Nothing here is in a static export.
  /** What a review of this system or container (null: the whole model) can be made of. */
  reviewChoices: (scope: string | null) => request<DesignReviewChoices>("GET", `/reviews/choices${scope === null ? "" : `?scope=${enc(scope)}`}`),
  startReview: (body: DesignReviewRequest, at?: MadeIn) => request<DesignReviewResponse>("POST", "/reviews", body, { at }),
  review: (id: string) => request<DesignReviewResponse>("GET", `/reviews/${enc(id)}`),
  deleteReview: (id: string, at?: MadeIn) => request("DELETE", `/reviews/${enc(id)}`, undefined, { at }),
  /** A task on the checklist made from a row; the answer is the task. */
  reviewFollowUp: (row: string, text: string, at?: MadeIn) => request<ChecklistItem>("POST", `/checklist/${enc(row)}/follow-up`, { text }, { at }),
  reviewComment: (row: string, body: { text: string; kind: CommentKind; target?: CommentTarget; author?: string }, at?: MadeIn) =>
    request<DesignReviewCommentResponse>("POST", `/checklist/${enc(row)}/comment`, body, { at }),
  deleteReply: (id: string, replyId: string) => request<CommentThread>("DELETE", `/comments/${enc(id)}/replies/${enc(replyId)}`),
  deleteRelationship: (id: string) => request("DELETE", `/relationships/${enc(id)}`),
  createTagGroup: (body: object) => request("POST", "/tag-groups", body),
  updateTagGroup: (name: string, body: object) => request("PUT", `/tag-groups/${enc(name)}`, body),
  deleteTagGroup: (name: string) => request("DELETE", `/tag-groups/${enc(name)}`),
  setCharacteristics: (body: (CharacteristicDef & { previousName?: string | null })[]) => request("PUT", "/characteristics", body),
  setCostSettings: (body: object) => request("PUT", "/cost-settings", body),
  createLens: (body: object) => request<{ id: string }>("POST", "/lenses", body),
  updateLens: (id: string, body: object) => request("PUT", `/lenses/${enc(id)}`, body),
  deleteLens: (id: string) => request("DELETE", `/lenses/${enc(id)}`),
  createFlow: (body: object) => request<{ key: string }>("POST", "/flows", body),
  makeVariant: (key: string, body: { label: string; group?: string; sourceLabel?: string }) => request<{ key: string }>("POST", `/flows/${enc(key)}/variants`, body),
  updateFlow: (key: string, body: object, at?: MadeIn) => request("PUT", `/flows/${enc(key)}`, body, { at }),
  deleteFlow: (key: string) => request("DELETE", `/flows/${enc(key)}`),
  changes: () => request<ChangesResponse>("GET", "/changes"),
  /** What a draft changes, whatever version is shown. */
  draftChanges: (id: string) => request<ChangeSet>("GET", "/changes", undefined, { headers: { "X-DP-Model": `draft:${id}`, "X-DP-Compare": "base" } }),
  decisions: () => request<Decision[]>("GET", "/decisions"),
  /** One decision as it is stored now, in the version a change is made in. */
  decision: (id: string, at?: MadeIn) => request<Decision>("GET", `/decisions/${enc(id)}`, undefined, { at }),
  /** The commits that changed it. Never asked in a static export. */
  decisionHistory: (id: string) => request<DecisionHistory>("GET", `/decisions/${enc(id)}/history`),
  /** What dp's checks find for the accepted decisions that name a rule. Never asked in a static export. */
  decisionCompliance: () => request<DecisionComplianceResponse>("GET", "/decisions/compliance"),
  // Hub-level: the same in a hub and for one project (HUB-03, HUB-04, HUB-06 and SEC-06).
  // About the server, not a project or a model version: asked the same way whatever is open (a refresh while a project or a draft is shown).
  // Reference notes (Wave 3): the project's (with the hub's), and the hub's own (`hubReference*`, a hub only).
  reference: () => request<ReferenceListResponse>("GET", "/reference", undefined, { hubLevel: true }),
  referenceEntry: (slug: string, scope?: "project" | "hub") => request<ReferenceEntry>("GET", `/reference/${enc(slug)}${scope ? `?scope=${scope}` : ""}`, undefined, { hubLevel: true }),
  copyReferenceFromHub: (slug: string) => request<ReferenceEntry>("POST", `/reference/${enc(slug)}/copy-from-hub`, {}, { hubLevel: true }),
  addReference: (body: ReferenceEntryInput) => request<ReferenceEntry>("POST", "/reference", body, { hubLevel: true }),
  updateReference: (slug: string, body: ReferenceEntryInput) => request<ReferenceEntry>("PUT", `/reference/${enc(slug)}`, body, { hubLevel: true }),
  deleteReference: (slug: string) => request<{ ok: boolean }>("DELETE", `/reference/${enc(slug)}`, undefined, { hubLevel: true }),
  addReferenceStarters: () => request<ReferenceListResponse>("POST", "/reference/starters", {}, { hubLevel: true }),
  hubReference: () => request<ReferenceListResponse>("GET", "/hub/reference", undefined, { project: null, hubLevel: true }),
  hubReferenceEntry: (slug: string) => request<ReferenceEntry>("GET", `/hub/reference/${enc(slug)}`, undefined, { project: null, hubLevel: true }),
  addHubReference: (body: ReferenceEntryInput) => request<ReferenceEntry>("POST", "/hub/reference", body, { project: null, hubLevel: true }),
  updateHubReference: (slug: string, body: ReferenceEntryInput) => request<ReferenceEntry>("PUT", `/hub/reference/${enc(slug)}`, body, { project: null, hubLevel: true }),
  deleteHubReference: (slug: string) => request<{ ok: boolean }>("DELETE", `/hub/reference/${enc(slug)}`, undefined, { project: null, hubLevel: true }),
  addHubReferenceStarters: () => request<ReferenceListResponse>("POST", "/hub/reference/starters", {}, { project: null, hubLevel: true }),
  hub: () => request<HubInfo>("GET", "/hub", undefined, { project: null, hubLevel: true }),
  home: () => request<HomeSummary>("GET", "/home", undefined, { project: null, hubLevel: true }),
  // Wave 34: the person's notices. `main: true`: a draft on screen never makes it a 404. Only the set parameters are sent.
  notices: (since: string | null, me: string | null) => request<NoticeList>("GET", `/notices${noticeQuery(since, me)}`, undefined, { main: true }),
  homeNotices: (since: string | null, me: string | null) => request<HomeNotices>("GET", `/home/notices${noticeQuery(since, me)}`, undefined, { project: null, hubLevel: true }),
  /** Titles and pictures of the diagrams that this browser opened last (CAN-14). One that the answer does not name is gone, or not for this person. */
  homeDiagrams: (recent: readonly { project: string; key: string }[]) =>
    request<HomeDiagrams>("GET", `/home/diagrams?${recent.map((r) => `recent=${enc(`${r.project}/${r.key}`)}`).join("&")}`, undefined, { project: null, hubLevel: true }),
  catalog: () => request<CatalogEntry[]>("GET", "/catalog", undefined, { hubLevel: true }),
  catalogUsage: () => request<SharedUsage>("GET", "/catalog/usage", undefined, { hubLevel: true }),
  history: (project?: string | null) => request<HistoryList>("GET", `/history${project ? `?project=${enc(project)}` : ""}`, undefined, { hubLevel: true }),
  // Committing `architecture/` (DRF-07). Each call names its project and `main: true`: the version on screen says nothing about it.
  commitState: (project: string | null) => request<CommitState>("GET", "/commit", undefined, { project, main: true }),
  commit: (project: string | null, input: CommitInput) => request<CommitAnswer>("POST", "/commit", input, { project, main: true }),
  commitOnApply: (project: string | null, on: boolean) => request<unknown>("PUT", "/commit/on-apply", { on }, { project, main: true }),
  /** `X-DP-Local`: the server accepts programs only from a page on its own computer, which sends this. */
  acceptPrograms: (project: string | null, body: { hash: string; elsewhere?: boolean }) =>
    request<GitPrograms>("POST", "/commit/programs", body, { project, main: true, headers: { "X-DP-Local": "1" } }),
  // Pushing those commits (DRF-07). `pushLook`, `push` ask the remote; nothing else does.
  pushState: (project: string | null) => request<PushState>("GET", "/push", undefined, { project, main: true }),
  pushLook: (project: string | null) => request<PushLook>("POST", "/push/look", {}, { project, main: true }),
  push: (project: string | null, of: string) => request<PushAnswer>("POST", "/push", { of }, { project, main: true }),
  proposeRemote: (project: string | null, address: string) => request<PushState>("PUT", "/push/remote", { address }, { project, main: true }),
  acceptRemote: (project: string | null, input: PushAcceptInput) => request<PushState>("POST", "/push/accept", input, { project, main: true }),
  // A new project (HUB-01): what the server asks back is a 409 with `existing` or `brought` (`createProject` in startChoice.ts).
  // `X-DP-Local`: a code folder outside the hub is accepted only from a page on the computer that runs dp, which sends this.
  addProject: (body: NewProjectBody) => request<NewProjectAnswer>("POST", "/hub/projects", body, { hubLevel: true, ...(body.codeRoot ? { headers: { "X-DP-Local": "1" } } : {}) }),
  /** A project's code folder (HUB-04). */
  projectSettings: (id: string) => request<HubProjectSettings>("GET", `/hub/projects/${enc(id)}/settings`, undefined, { project: null, hubLevel: true, headers: { "X-DP-Local": "1" } }),
  saveProjectSettings: (id: string, body: CodeFolderBody) => request<HubProjectSettings>("PATCH", `/hub/projects/${enc(id)}`, body, { project: null, hubLevel: true, headers: { "X-DP-Local": "1" } }),
  hubFolders: () => request<HubFoldersAnswer>("GET", "/hub/folders", undefined, { project: null, hubLevel: true }),
  // Remove a project from the hub (Wave 24): the preview lists what "delete the files" would delete.
  removalPreview: (id: string) => request<ProjectRemovalPreview>("GET", `/hub/projects/${enc(id)}/removal`, undefined, { project: null, hubLevel: true }),
  removeProject: (id: string, body: { deleteFiles?: boolean; paths?: string[]; historyState?: string | null }) =>
    request<ProjectRemovalAnswer>("DELETE", `/hub/projects/${enc(id)}`, body, { project: null, hubLevel: true }),
  // People and roles (SEC-04, SEC-05). People: about the server (the project a change is about is in the body). Roles: one project's
  // definitions (`project`: its ID in a hub, null for a single project; undefined: the project open now).
  people: () => request<PeopleList>("GET", "/people", undefined, { project: null, hubLevel: true }),
  addPerson: (body: { name: string; role: string; projects?: Record<string, string>; hub?: string[] }) => request<OneTimePasswordAnswer>("POST", "/people", body, { project: null, hubLevel: true }),
  changePersonRole: (name: string, body: { project?: string; role?: string; everywhere?: string }) =>
    request<{ person: Person }>("PATCH", `/people/${enc(name)}`, body, { project: null, hubLevel: true }),
  setPersonHub: (name: string, hubPermissions: string[]) => request<{ person: Person }>("PUT", `/people/${enc(name)}/hub`, { hub: hubPermissions }, { project: null, hubLevel: true }),
  removePerson: (name: string) => request<{ ok: boolean }>("DELETE", `/people/${enc(name)}`, undefined, { project: null, hubLevel: true }),
  resetPassword: (name: string) => request<OneTimePasswordAnswer>("POST", `/people/${enc(name)}/password`, undefined, { project: null, hubLevel: true }),
  roles: (project?: string | null) => request<RolesInfo>("GET", "/roles", undefined, { project, hubLevel: true }),
  pendingRoles: (project?: string | null) => request<RolesPending>("GET", "/roles/pending", undefined, { project, hubLevel: true }),
  saveRoles: (project: string | null, roles: RoleDef[]) => request<RolesAnswer>("PUT", "/roles", { roles }, { project, hubLevel: true }),
  acceptRoles: (project: string | null, hash: string) => request<RolesAnswer>("POST", "/roles/accept", { hash }, { project, hubLevel: true }),
  credentials: () => request<CredentialList>("GET", "/credentials", undefined, { hubLevel: true }),
  addCredential: (body: { name: string; provider: string; host?: string; scopes: string[]; note: string; value: string }) => request("POST", "/credentials", body, { hubLevel: true }),
  rotateCredential: (name: string, body: { value: string; host?: string }) => request("PUT", `/credentials/${enc(name)}`, body, { hubLevel: true }),
  updateCredential: (name: string, body: { provider?: string; scopes?: string[]; note?: string }) => request("PATCH", `/credentials/${enc(name)}`, body, { hubLevel: true }),
  testCredential: (name: string) => request<CredentialTestAnswer>("POST", `/credentials/${enc(name)}/test`, undefined, { hubLevel: true }),
  backupCredentials: (body: { to: string; passphrase: string }) => request<CredentialBackupAnswer>("POST", "/credentials/backup", body, { hubLevel: true }),
  restoreCredentials: (body: { from: string; passphrase: string; confirm?: string[] }) => request<CredentialRestoreAnswer>("POST", "/credentials/restore", body, { hubLevel: true }),
  removeCredential: (name: string) => request("DELETE", `/credentials/${enc(name)}`, undefined, { hubLevel: true }),
  // A project's linked copies of catalog elements; `project` given: that project's main model (the catalog page).
  fromCatalog: (catalogId: string, parentId: string | null = null, project?: string) =>
    request<{ id: string }>("POST", "/elements/from-catalog", { catalogId, parentId }, project ? { project, main: true } : {}),
  linkCatalog: (id: string, catalogId: string) => request("POST", `/elements/${enc(id)}/catalog`, { catalogId }),
  syncCatalog: (id: string, project?: string) => request("POST", `/elements/${enc(id)}/catalog/sync`, {}, project ? { project, main: true } : {}),
  unlinkCatalog: (id: string) => request("DELETE", `/elements/${enc(id)}/catalog`),
  /** Wave 20b: adds a text after what an element's or a line's note holds, in the version shown. */
  addNote: (target: { type: "element" | "relationship"; id: string }, text: string) => request("POST", "/notes", { target, text }),
  createDecision: (body: DecisionInput & { attachments?: AttachmentChange }) => request<{ id: string }>("POST", "/decisions", body),
  updateDecision: (id: string, body: DecisionInput & { attachments?: AttachmentChange }, at?: MadeIn) => request("PUT", `/decisions/${enc(id)}`, body, { at }),
  setDecisionStatus: (id: string, status: DecisionStatus, at?: MadeIn) => request("PATCH", `/decisions/${enc(id)}/status`, { status }, { at }),
  deleteDecision: (id: string) => request("DELETE", `/decisions/${enc(id)}`),
  createDraft: (body: { title: string; description?: string }) => request<{ id: string }>("POST", "/drafts", body),
  updateDraft: (id: string, body: { title?: string; description?: string; branch?: string; link?: string; deprecated?: DeprecatedChange }) => request("PATCH", `/drafts/${enc(id)}`, body),
  deleteDraft: (id: string) => request("DELETE", `/drafts/${enc(id)}`),
  // Update a draft from main. About the draft in the path, so the version on screen (a git version, say) says nothing about it.
  rebasePreview: (id: string, choices: RebaseChoice[]) => request<RebasePreview>("POST", `/drafts/${enc(id)}/rebase-preview`, { choices }, { main: true }),
  rebaseDraft: (id: string, choices: RebaseChoice[]) => request<RebaseResponse>("POST", `/drafts/${enc(id)}/rebase`, { choices }, { main: true }),
  applyPreview: (id: string, code = true) => request<ApplyPreviewResponse>("GET", `/drafts/${enc(id)}/apply-preview${code ? "" : "?code=0"}`),
  /** `of`: what the preview on screen was made of. The server refuses (409, see `isStale`) once the draft or main is another one. */
  applyDraft: (id: string, code: boolean, deleteThreads: string[], of: string, followUps: ApplyFollowUp[] = []) =>
    request<ApplyResponse>("POST", `/drafts/${enc(id)}/apply`, { code, deleteThreads, of, ...(followUps.length ? { followUps } : {}) }),
  // What a person's coding agent changed in a draft (Wave 36). About the draft in the path, as the update from main.
  agentChanges: (id: string, run?: number, take?: string) => {
    const q = new URLSearchParams({ ...(run === undefined ? {} : { run: String(run) }), ...(take === undefined ? {} : { take }) }).toString();
    return request<AgentChangesResponse>("GET", `/drafts/${enc(id)}/agent-changes${q ? `?${q}` : ""}`, undefined, { main: true });
  },
  takeOut: (id: string, body: { run: number; keys: string[]; version: string }) => request<TakeOutResponse>("POST", `/drafts/${enc(id)}/take-out`, body, { main: true }),
  putBack: (id: string, body: { run: number; version: string }) => request<PutBackResponse>("POST", `/drafts/${enc(id)}/put-back`, body, { main: true }),
  plan: (id: string, against: string | null) => request<CodingPlan>("GET", `/drafts/${enc(id)}/plan${against ? `?against=${enc(against)}` : ""}`),
  // Import (COD-02): the page, an import file, the handoff, the review of an import draft (the draft the context selects).
  importOverview: () => request<ImportOverview>("GET", "/import"),
  importExample: () => request<ImportExample>("GET", "/import/example"),
  importScan: () => request<ImportOverview>("POST", "/import/scan"),
  importIntake: (intake: unknown) => request<ImportOverview>("PUT", "/import/intake", intake),
  importCheck: (text: string) => request<ImportCheck>("POST", "/import/check", { text }),
  importFile: (text: string, title?: string) => request<ImportDraftResult>("POST", "/import/file", { text, ...(title ? { title } : {}) }),
  /** `chat`: for a chat app that cannot open files. `main`: the guided import, which is about the main model whatever version is shown. */
  importHandoff: (body: HandoffPart & { text?: string; chat?: true }, main = false) => request<HandoffOffer>("POST", "/import/handoff", body, { main }),
  /** `part`: what the answer is about. The server refuses it when the last prompt it wrote was about something else. */
  importHandoffResult: (part: HandoffPart, text?: string, main = false) =>
    request<ImportDraftResult>("POST", "/import/handoff/result", { ...(text === undefined ? {} : { text }), for: part }, { main }),
  /** The same answer, beside the questions of the guided import: no draft is made. */
  importHandoffCards: (part: HandoffPart, text?: string) =>
    request<ImportCardsResult>("POST", "/import/handoff/result", { ...(text === undefined ? {} : { text }), into: "cards", for: part }, { main: true }),
  importIgnore: (path: string, remove = false) => request<ImportOverview>("POST", "/import/ignore", { path, ...(remove ? { remove: true } : {}) }),
  importLevel: (level: ScanLevel, final: boolean) => request<ImportOverview>("POST", `/import/levels/${level}`, { final }),
  // The guided import (COD-17): always about the main model. The files and the search are for the card's own key code field.
  interview: () => request<InterviewResponse>("GET", "/import/interview", undefined, { main: true }),
  interviewSave: (body: InterviewSave) => request<InterviewSaveResult>("PUT", "/import/interview/answers", body, { main: true }),
  interviewBuild: (section: string) => request<InterviewBuildResult>("POST", "/import/interview/build", { section }, { main: true }),
  interviewFiles: (card: string) => request<InterviewFilesAnswer>("GET", `/import/interview/files?card=${enc(card)}`, undefined, { main: true }),
  interviewSearch: (card: string, q: string) => request<CodeSearchResult>("GET", `/import/interview/search?card=${enc(card)}&q=${enc(q)}`, undefined, { main: true }),
  // The digests of the code (COD-13): always about the main model. A look reads files, so the server stops when `signal` says that nobody waits.
  digests: (signal?: AbortSignal) => request<DigestsResponse>("GET", "/digests", undefined, { main: true, signal }),
  digest: (id: string, signal?: AbortSignal) => request<DigestResponse>("GET", `/digests/${enc(id)}`, undefined, { main: true, signal }),
  digestsBuild: (body: DigestBuildRequest) => request<DigestBuildResult>("POST", "/digests/build", body, { main: true }),
  digestSummary: (id: string, body: DigestSummaryRequest) => request<DigestResponse>("POST", `/digests/${enc(id)}/summary`, body, { main: true }),
  importReview: () => request<ImportReviewResponse>("GET", "/import/review"),
  /** One review item: `key` is `object:<id>`, `relationship:<id>`, ... (the ":" stays as it is in the path). */
  reviewItem: (key: string, body: { action: "verify" | "accept" | "reject" | "pending" | "feedback"; text?: string }) =>
    request<ReviewActionResult>("POST", `/import/review/items/${enc(key).replace(/%3A/gi, ":")}`, body),
  /** Check every item again; for a draft whose review file is lost, this makes the review again from the import file (every item pending). */
  reviewVerifyAll: () => request<{ review: ImportReviewResponse["review"] }>("POST", "/import/review/verify", {}),
  reviewAcceptAll: () => request<AcceptAllResult>("POST", "/import/review/accept-all", {}),
  reviewDraftFeedback: (text: string) => request<{ review: ImportReviewResponse["review"] }>("POST", "/import/review/feedback", { text }),
  // BMO (COD-02): the status, the settings, a preview of what would be sent, a run.
  /** `project`: the project whose role list applies (the run button); the settings page uses `bmoHub`. */
  bmo: (project?: string | null) =>
    request<BmoStatus>("GET", "/bmo", undefined, project ? { project } : {}).then((s) => (s.canRun.reason ? { ...s, canRun: { ...s.canRun, reason: plainPermissions(s.canRun.reason) } } : s)),
  /** The settings page: the hub's own settings (no project header; a hub answers them itself, a single project is its own hub). */
  bmoHub: () => request<BmoStatus>("GET", "/bmo", undefined, { project: null, hubLevel: true }),
  bmoHubSettings: (settings: BmoSettingsData) => request<BmoStatus>("PUT", "/bmo/settings", settings, { project: null, hubLevel: true }),
  /** Accept the settings' command on this machine: `hash` is the `commandAcceptance.hash` the status showed (409 when it changed since). */
  bmoAcceptCommand: (hash: string) => request<BmoStatus>("POST", "/bmo/command/accept", { hash }, { project: null, hubLevel: true }),
  /** A line typed in the chat, run as one of BMO's fixed commands (find, help, show, notes, decisions about): computed, no LLM. */
  bmoCommand: (line: string) => request<BmoCommandResult>("GET", `/bmo/command?line=${enc(line)}`),
  helpNews: () => request<HelpNewsResponse>("GET", "/help/news", undefined, { project: null, hubLevel: true }),
  helpSearch: (q: string, limit?: number) => request<HelpSearchResponse>("GET", `/help/search?q=${enc(q)}${limit ? `&limit=${limit}` : ""}`),
  /**
   * The search of the page (CAN-14): everything but files, the best of all kinds (null) or of these together, or as many as there can be of a
   * single one, and of dp's own docs those for who uses it.
   */
  find: (q: string, kinds: readonly FindKind[] | null, signal?: AbortSignal) =>
    request<FindResponseNoFiles>("GET", `/find?q=${enc(q)}&files=0&docs=use${kinds ? `&kinds=${kinds.join(",")}` : ""}&limit=${kinds?.length === 1 ? FIND_KIND_MAX : FIND_MAX}`, undefined, { signal }),
  /** The files, which take longer: the best places, or `all` files. The hits come with them and are kept to one. */
  findFiles: (q: string, all: boolean, signal?: AbortSignal) => request<FindResponse>("GET", `/find?q=${enc(q)}&limit=1${all ? "&files=all" : ""}`, undefined, { signal }).then((r) => r.files),
  context: (target: string, opts: { for?: "explain" | "review" | "code"; code?: boolean } = {}) =>
    request<ContextResponse>("GET", `/context?target=${enc(target)}${opts.for ? `&for=${opts.for}` : ""}${opts.code ? "&code=1" : ""}&format=json`),
  // `into`: for the cards of the guided import, which is about the main model whatever version is shown.
  bmoPreview: (body: { task: BmoTaskId; into?: "cards" } & Record<string, unknown>, signal?: AbortSignal) => request<BmoPreview>("POST", "/bmo/preview", body, { signal, main: aboutMain(body) }),
  bmoRun: (body: { task: BmoTaskId; hash: string; into?: "cards" } & Record<string, unknown>, signal?: AbortSignal) =>
    request<BmoRunResult>("POST", "/bmo/run", body, { signal, main: aboutMain(body) }),
  /** Wave 25a: write the previewed prompt for the person's own agent or chat app (the preview was made with route "handoff"). */
  /** Refused with 409 `BmoUnreadAnswer` when it would delete an answer nobody has read; `replace` writes all the same, `keep` keeps one to this same prompt. */
  bmoHandoff: (body: { task: BmoTaskId; hash: string; into?: "cards"; replace?: true; keep?: true } & Record<string, unknown>) =>
    request<HandoffOffer>("POST", "/bmo/handoff", body, { main: aboutMain(body) }),
  /** Read the answer back (result.json, or a pasted `reply`); checked as a direct answer is. */
  bmoHandoffResult: (body: { task: BmoTaskId; into?: "cards" } & Record<string, unknown>) => request<BmoRunResult>("POST", "/bmo/handoff/result", body, { main: aboutMain(body) }),
  /** Wave 20: "Talk it through". Always about main, whatever version is on screen. */
  /** The main model, whatever version is shown. */
  stateOfMain: () => request<AppState>("GET", "/state", undefined, { main: true }),
  talk: (signal?: AbortSignal) => request<BmoTalk>("GET", "/bmo/talk", undefined, { main: true, signal }),
  talkChange: (change: BmoTalkChange) => request<BmoTalk>("PATCH", "/bmo/talk", change, { main: true }),
  /** Wave 33: the person's own stored conversations. */
  bmoConversations: () => request<BmoConversationList>("GET", "/bmo/conversations"),
  bmoConversation: (id: string) => request<BmoConversation>("GET", `/bmo/conversations/${enc(id)}`),
  /** Plan the turns of a question and store them; nothing is sent. */
  bmoPlanTurns: (body: { task: "ask" | "import-level" | "suggest-labels"; into?: "cards" } & Record<string, unknown>, signal?: AbortSignal) =>
    request<BmoConversation>("POST", "/bmo/conversations", body, { signal, main: !!body.into }),
  /** Plan what still waits of the last split again. */
  bmoPlanRest: (id: string, body: { route?: "handoff"; into?: "cards" }, signal?: AbortSignal) =>
    request<BmoConversation>("POST", `/bmo/conversations/${enc(id)}/plan`, body, { signal, main: !!body.into }),
  /** Wave 33b: one draft of the answers the parts of an import have (no LLM). */
  bmoMakeDraft: (id: string) => request<ImportDraftResult>("POST", `/bmo/conversations/${enc(id)}/draft`, {}),
  /** The same answers onto the cards of the guided import, where everyone in the project sees them. */
  bmoPutOnCards: (id: string) => request<ImportCardsResult>("POST", `/bmo/conversations/${enc(id)}/cards`, {}, { main: true }),
  bmoDeleteConversation: (id: string) => request<BmoConversationDeleted>("DELETE", `/bmo/conversations/${enc(id)}`),
  /** `project`: the project whose list this is (a hub's settings page picks one; null = the hub itself, undefined = the current one). */
  bmoNotSecret: (project?: string | null) => request<BmoNotSecretList>("GET", "/bmo/not-secret", undefined, { project }),
  bmoNotSecretSave: (entries: BmoNotSecretEntry[], project?: string | null) => request<BmoNotSecretList>("PUT", "/bmo/not-secret", { entries }, { project }),
  /** Claude Code on the computer that runs dP: look for it, or (`connect`) also ask it one tiny question and use it from now on. */
  bmoClaude: (connect = false) => request<BmoClaude>("POST", "/bmo/claude", connect ? { connect } : {}, { project: null, hubLevel: true }),
  /** What the local runtime says about the saved settings' model (`bmo.settings`; Wave 14a). The hub's own settings, as `bmoHub`. */
  bmoRuntime: () => request<BmoRuntime>("POST", "/bmo/runtime", {}, { project: null, hubLevel: true }),
  bmoTest: (route?: "direct" | "handoff" | "command", project?: string | null) => request<BmoRouteTest>("POST", "/bmo/test", route ? { route } : {}, { project }),
};

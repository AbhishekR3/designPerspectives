/**
 * System testing mode: one session per project (RUN-06).
 *
 * The session owns the intercept points, the calls that came through them (the run log), the calls that are
 * paused, the breakpoints and the watched fields. There is one stream of traffic, so everyone with the testing
 * right shares one session: the first person to release a paused call wins, a second release is refused.
 *
 * What is kept where:
 *   - memory only: the run log and every body, with their real values (the browser gets them masked). A masked text is made when it is
 *     asked for and not kept (keptMessage.ts)
 *   - `.dp/testing.json` (outside git, mode 0600): the port of each point, breakpoints, watches, options
 *   - `.dp/testing-log.jsonl` (outside git, mode 0600), only when it is switched on: a line about each finished call (testingLog.ts)
 *
 * A paused call cannot hang a system for ever: at most `maxHeld` calls are paused, and no more of them than hold MAX_LOG_BYTES of
 * bodies; each is released unchanged after `holdSeconds`, and all are released when no testing page has asked for the state for
 * PRESENCE_MS. The note of a call says why it was not paused, and `acts` who did what with it.
 *
 * Points resolve against the main model only: they run outside any request, and a draft must not be able to
 * change where live traffic goes.
 */

import type http from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import type { LiveShape } from "../core/contractFindings.js";
import { logError } from "../core/logContext.js";
import { ModelError } from "../core/modelEdits.js";
import { privateFolder } from "../core/privateFolder.js";
import {
  breakpointHits,
  checkHeader,
  checkTarget,
  cleanBreakpoint,
  cleanField,
  interceptGroup,
  maskMessage,
  matchCall,
  mergeMasked,
  secretHeader,
  type InterceptGroup,
  type RawMessage,
} from "../core/testing.js";
import { ensureGitignored } from "../core/users.js";
import { atomicWrite, isObj, readPlainFile } from "../core/util.js";
import type { Workspace } from "../core/workspace.js";
import { MASK } from "../shared/secretFields.js";
import {
  WATCH_VALUES_MAX,
  type Breakpoint,
  type CallMessage,
  type InterceptPoint,
  type ReleaseAction,
  type TestCall,
  type TestCallAct,
  type TestCallDetail,
  type TestingOptions,
  type TestingState,
  type Watch,
} from "../shared/types.js";
import {
  closeListener,
  headerPairs,
  hostOk,
  listen,
  MAX_HELD_BYTES,
  passUpgrade,
  pipeBack,
  plain,
  readBody,
  reply,
  send,
  UPSTREAM_TIMEOUT_MS,
  UpstreamError,
  type Listener,
} from "./interceptProxy.js";
import { KeptMessage, NO_BODY } from "./keptMessage.js";
import { TestingLog, whyNotWritten } from "./testingLog.js";

export const MAX_CALLS = 1000;
/** All bodies kept for the run log together (and headers beyond the ordinary, keptMessage.ts); the oldest bodies are dropped first. The paused calls together hold no more than this either. */
export const MAX_LOG_BYTES = 32_000_000;
/** The state holds every call: of a longer path it has the start only, and the call itself has all of it. As long as an endpoint can be. */
export const SHOWN_PATH_MAX = 500;
/** With no testing page asking for the state for this long, nothing is paused. */
export const PRESENCE_MS = 30_000;
export const MAX_REPLY_DELAY_MS = 30_000;
/** The state holds the whole run log and changes several times for each call: a waiting page hears of changes at most this often. */
export const JOIN_MS = 100;
const FILE = "testing.json";
const HOLD_SECONDS = { min: 10, max: 600 };
const HELD_CALLS = { min: 1, max: 200 };
const MAX_BREAKPOINTS = 100;
const MAX_WATCHES = 20;
/** The session's file: nothing of a larger one is read, and no more points than this, because each state looks every point up in the model. */
const FILE_MAX_BYTES = 5_000_000;
const MAX_SAVED_POINTS = 500;
const DEFAULT_OPTIONS: TestingOptions = { holdSeconds: 120, maxHeld: 50, logFile: false };

/** The request cannot be done in the state the session is in (HTTP 409), or names something that is not there (404). */
export class TestingError extends Error {
  constructor(
    readonly status: 404 | 409,
    message: string,
  ) {
    super(message);
  }
}

export interface TestSessionOptions {
  /** The project folder: the session's file is `<root>/.dp/testing.json`. */
  root: string;
  /** The main model, as it is now. */
  workspace: () => Workspace;
  /** Hosts besides this machine that points may forward to (--allow-target-host). */
  allowHosts?: string[];
  /** Set: the mode is off here, and this says why. */
  unavailable?: string | null;
  /** Whether sign-in is on. With it off, a name that `.dp/testing.json` has from before is not shown. */
  signIn?: () => boolean;
  now?: () => number;
  /** How long with no testing page before nothing is paused (tests). */
  presenceMs?: number;
  /** How long a target may take to answer (tests). */
  upstreamMs?: number;
}

interface PointRec {
  group: InterceptGroup;
  port: number | null;
  listener: Listener | null;
  error?: string;
}

/** Somebody asked for a pause: their name with sign-in on. */
interface Asked {
  by?: string;
}
/** Why a call pauses: a breakpoint (`by` is who set it), or somebody asked for it. */
interface Cause extends Asked {
  breakpoint?: Breakpoint;
}

/** How a paused call goes on: what a person chose, already checked, or what happened instead. `message` null: unchanged. */
type Resolution =
  | { do: "continue"; message: RawMessage | null; pauseOnReply: Asked | null; step: Asked | null }
  | { do: "drop" }
  | { do: "reply"; message: RawMessage; delayMs: number }
  | { do: "auto"; note: string }
  | { do: "gone" };

interface Rec {
  call: TestCall;
  target: URL;
  self: string;
  request: KeptMessage;
  response: KeptMessage | null;
  /** The bodies were dropped to keep the log small: the call cannot be resent. */
  dropped: boolean;
  /** The request was passed on as it arrived, so dp does not have it: the call cannot be resent. */
  unread: boolean;
  /** Set while the call is paused. */
  resolve?: (r: Resolution) => void;
}

interface Client {
  req: http.IncomingMessage;
  res: http.ServerResponse;
}

interface Saved {
  points: Record<string, { port: number; relationshipId: string; stageId?: string }>;
  breakpoints: Breakpoint[];
  watches: Watch[];
  options: TestingOptions;
}

const named = (by: string | undefined): Asked => (by ? { by } : {});

/** What it has in memory, as it counts for the log's limit. */
const sizeOf = (r: Rec): number => r.request.size + (r.response?.size ?? 0);

const startOf = (path: string): string => (path.length > SHOWN_PATH_MAX ? `${path.slice(0, SHOWN_PATH_MAX - 1)}…` : path);
/** A call as the state holds it. */
const rowOf = ({ call }: Rec): TestCall => ({
  ...call,
  path: startOf(call.path),
  suggested: call.suggested && { ...call.suggested, path: startOf(call.suggested.path) },
  acts: [...call.acts],
});

/** Not over yet: on its way to the target or back, or paused. */
const underWay = ({ call: { state } }: Rec): boolean => state === "forwarded" || state === "held-request" || state === "held-response";

/** Add to what is said of a call; the same thing is said once. */
function addNote(call: TestCall, note: string): void {
  if (!call.note) call.note = note;
  else if (!call.note.split("; ").includes(note)) call.note += `; ${note}`;
}

const REQUEST_TOO_LARGE = "request body over 1 MB: passed through without pausing";
const REPLY_TOO_LARGE = "reply body over 1 MB: passed through without pausing";
const CALLER_LEFT = "the caller left before the reply ended";
const BROKE = "something went wrong in dP, so it ended this call";

export class TestSession {
  private readonly now: () => number;
  private readonly allowHosts: string[];
  private readonly presenceMs: number;
  private readonly upstreamMs: number;
  /** When a paused call last went on. */
  private freedAt = -Infinity;
  private points = new Map<string, PointRec>();
  /** The points that are being opened: a second request for one waits for the first. */
  private opening = new Map<string, Promise<InterceptPoint>>();
  private saved: Saved["points"] = {};
  private breakpoints: Breakpoint[] = [];
  private watches: Watch[] = [];
  private options: TestingOptions = { ...DEFAULT_OPTIONS };
  private recs: Rec[] = [];
  private held: string[] = [];
  /** The next call or reply is to be paused, and who asked for it. */
  private stepping: Asked | null = null;
  private log: TestingLog;
  private version = 1;
  /** The version that waiting pages were last told of. A newer one has `quiet` or `soon` set, which tells them. */
  private told = 1;
  private quiet: ReturnType<typeof setTimeout> | null = null;
  private soon: ReturnType<typeof setImmediate> | null = null;
  private seq = 0;
  private waiters = new Set<() => void>();
  private waiting = 0;
  private lastSeen = 0;
  private sweep: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(private readonly opts: TestSessionOptions) {
    this.now = opts.now ?? Date.now;
    this.allowHosts = (opts.allowHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean);
    this.presenceMs = opts.presenceMs ?? PRESENCE_MS;
    this.upstreamMs = opts.upstreamMs ?? UPSTREAM_TIMEOUT_MS;
    this.log = new TestingLog(opts.root);
    if (!opts.unavailable) this.load();
  }

  // ---------------------------------------------------------------- the session's file

  private load(): void {
    let data: unknown;
    try {
      const dir = privateFolder(this.opts.root, [".dp"], 1, false);
      data = JSON.parse((dir && readPlainFile(path.join(dir, FILE), FILE_MAX_BYTES))?.toString("utf-8") ?? "null");
    } catch {
      return; // not readable, or behind a link: start empty
    }
    if (!isObj(data)) return;
    if (isObj(data.points))
      for (const [id, p] of Object.entries(data.points).slice(0, MAX_SAVED_POINTS))
        if (isObj(p) && isPort(p.port) && typeof p.relationshipId === "string")
          this.saved[id] = { port: p.port, relationshipId: p.relationshipId, ...(typeof p.stageId === "string" ? { stageId: p.stageId } : {}) };
    // Breakpoints and watches that no longer fit the model are dropped one by one.
    const ws = this.opts.workspace();
    const names = this.opts.signIn?.() ?? true;
    for (const b of Array.isArray(data.breakpoints) ? data.breakpoints.slice(0, MAX_BREAKPOINTS) : []) {
      try {
        const by = names && isObj(b) && typeof b.by === "string" ? b.by.slice(0, 200) : undefined;
        this.breakpoints.push({ ...cleanBreakpoint(ws, b), ...named(by) });
      } catch {
        /* its object is gone */
      }
    }
    for (const w of Array.isArray(data.watches) ? data.watches.slice(0, MAX_WATCHES) : []) {
      try {
        if (isObj(w) && typeof w.id === "string") this.watches.push({ id: w.id, field: cleanField(w.field) });
      } catch {
        /* not a field any more */
      }
    }
    if (isObj(data.options)) {
      const { holdSeconds, maxHeld, logFile } = data.options;
      this.options = { holdSeconds: clamp(holdSeconds, HOLD_SECONDS, DEFAULT_OPTIONS.holdSeconds), maxHeld: clamp(maxHeld, HELD_CALLS, DEFAULT_OPTIONS.maxHeld), logFile: logFile === true };
    }
  }

  /**
   * The session changed: the pages are told, and its file is written, never through a link. Last in what changes it, because a save that is
   * refused takes nothing back: whoever asked is told that the change holds until dp stops.
   */
  private changed(): void {
    this.bump();
    const data: Saved = { points: this.saved, breakpoints: this.breakpoints, watches: this.watches, options: this.options };
    try {
      const dir = privateFolder(this.opts.root, [".dp"], 1, true)!; // null only when it is not to be made
      ensureGitignored(this.opts.root);
      atomicWrite(path.join(dir, FILE), JSON.stringify(data, null, 2) + "\n", 0o600);
    } catch (e) {
      throw new ModelError(`This holds until dP stops, but it could not be saved: ${whyNotWritten(e)}.`);
    }
  }

  // ---------------------------------------------------------------- state and waiting for a change

  /**
   * The state changed. Waiting pages are told at once when they were told nothing for JOIN_MS, else when that time is over, of all
   * changes together. `atOnce`: a call was paused or goes on, which a person waits for; they are told when what goes with it is done.
   */
  private bump(atOnce = false): void {
    this.version++;
    if (this.closed) return;
    if (atOnce) this.soon ??= setImmediate(() => this.tell());
    else if (!this.quiet && !this.soon) this.tell();
  }

  private tell(): void {
    this.hush();
    this.told = this.version;
    for (const w of [...this.waiters]) w();
    this.quiet = setTimeout(() => {
      this.quiet = null;
      if (this.told !== this.version) this.tell();
    }, JOIN_MS).unref();
  }

  private hush(): void {
    if (this.quiet) clearTimeout(this.quiet);
    if (this.soon) clearImmediate(this.soon);
    this.quiet = null;
    this.soon = null;
  }

  private present(): boolean {
    return this.waiting > 0 || this.now() - this.lastSeen < this.presenceMs;
  }

  private available(): void {
    if (this.opts.unavailable) throw new TestingError(409, this.opts.unavailable);
    if (this.closed) throw new TestingError(409, "The testing session is closed.");
  }

  private pointOf(id: string, p: PointRec | null): InterceptPoint {
    const s = this.saved[id];
    let group = p?.group;
    let error = p?.error;
    if (!group && s) {
      try {
        group = interceptGroup(this.opts.workspace(), s.relationshipId, s.stageId);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    const port = p?.port ?? s?.port ?? null;
    const open = !!p?.listener;
    return {
      id,
      relationshipId: group?.relationshipId ?? s?.relationshipId ?? "",
      ...((group?.stageId ?? s?.stageId) ? { stageId: group?.stageId ?? s?.stageId } : {}),
      members: group?.members ?? [],
      callerId: group?.callerId ?? "",
      targetElementId: group?.targetElementId ?? "",
      target: group?.target ?? "",
      port,
      url: open ? p!.listener!.origin : null,
      state: open ? "open" : error && !group ? "error" : "saved",
      ...(error ? { error } : {}),
    };
  }

  /** The state a testing page shows. Asking for it counts as "a testing page is open". */
  state(): TestingState {
    if (this.opts.unavailable)
      return { available: false, reason: this.opts.unavailable, version: 0, points: [], breakpoints: [], watches: [], calls: [], held: [], stepping: false, options: this.options, watchValues: {} };
    this.lastSeen = this.now();
    this.refreshPoints();
    const ids = new Set([...this.points.keys(), ...Object.keys(this.saved)]);
    return {
      available: true,
      version: this.version,
      points: [...ids].sort().map((id) => this.pointOf(id, this.points.get(id) ?? null)),
      breakpoints: this.breakpoints,
      watches: this.watches,
      calls: this.recs.map(rowOf),
      held: [...this.held],
      stepping: this.stepping !== null,
      options: this.options,
      ...(this.options.logFile && this.log.problem ? { logProblem: this.log.problem } : {}),
      watchValues: this.watchValues(),
    };
  }

  /** The last values of each watch. The newest calls are looked at first, and no more of them than it takes. */
  private watchValues(): TestingState["watchValues"] {
    const fields = this.watches.map((w) => w.field);
    const rows = this.watches.map((): { callId: string; value: string }[] => []);
    for (let i = this.recs.length - 1; i >= 0 && rows.some((r) => r.length < WATCH_VALUES_MAX); i--) {
      const { call, request, response } = this.recs[i]!; // i is a position in recs
      for (const message of [response, request]) {
        const values = message?.watched(fields);
        for (const [n, field] of fields.entries()) {
          const value = values?.get(field) ?? null;
          const row = rows[n]!; // one for each watch
          if (value !== null && row.length < WATCH_VALUES_MAX) row.push({ callId: call.id, value });
        }
      }
    }
    return Object.fromEntries(this.watches.map((w, n) => [w.id, rows[n]!.reverse()])); // one for each watch
  }

  /**
   * The state, at once when there is something newer than `since` to tell, otherwise when there is or after `ms`. `signal` ends the wait of a
   * page that was closed: it counts as open until then, and no longer.
   */
  async wait(since: number, ms: number, signal?: AbortSignal): Promise<TestingState> {
    // Newer than what this session has: the page is from before a restart.
    if (this.opts.unavailable || this.closed || since < this.told || since > this.version || ms <= 0 || signal?.aborted) return this.state();
    this.waiting++;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        this.waiters.delete(tell);
        resolve();
      };
      // Told of what it has already: it waits on.
      const tell = () => (this.version !== since || this.closed) && done();
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      this.waiters.add(tell);
    });
    this.waiting--;
    return this.state();
  }

  /**
   * The shapes of the last call on each relationship, for the rule that holds them against its example data. A call that a person
   * changed or answered is left out (it holds what they typed), as is a reply that is no success. Kept in memory only. Asking does
   * not count as a testing page being open.
   */
  lastShapes(): LiveShape[] {
    const seen = new Set<string>();
    const out: LiveShape[] = [];
    for (let i = this.recs.length - 1; i >= 0; i--) {
      const r = this.recs[i]!; // i is a position in recs
      const { relationshipId, edited, status } = r.call;
      if (edited || seen.has(relationshipId)) continue;
      seen.add(relationshipId);
      if (r.dropped) continue;
      const sides = [
        ["request", r.request.shape()],
        ["response", r.response && status !== null && status < 300 ? r.response.shape() : null],
      ] as const;
      for (const [side, fields] of sides) if (fields) out.push({ relationshipId, side, fields });
    }
    return out;
  }

  private rec(id: string): Rec {
    const r = this.recs.find((x) => x.call.id === id);
    if (!r) throw new TestingError(404, "That call is not in the run log any more.");
    return r;
  }

  detail(id: string): TestCallDetail {
    this.available();
    const r = this.rec(id);
    return { ...r.call, acts: [...r.call.acts], request: r.request.shown(), response: r.response?.shown() ?? null };
  }

  // ---------------------------------------------------------------- intercept points

  /** Points follow the model: one whose relationship or address is gone, or whose address changed to somewhere not allowed, closes. */
  private refreshPoints(): void {
    let ws: Workspace;
    try {
      ws = this.opts.workspace();
    } catch {
      return; // the model cannot be read just now: keep what is open
    }
    for (const [id, p] of this.points) {
      try {
        const group = interceptGroup(ws, p.group.relationshipId, p.group.stageId);
        checkTarget(group.target, this.allowHosts);
        if (group.id !== id) throw new ModelError("Its caller or target changed in the model. Open it again from the relationship.");
        p.group = group;
      } catch (e) {
        p.error = `Closed: ${(e as Error).message}`;
        if (!p.listener) continue;
        void closeListener(p.listener);
        p.listener = null;
        this.bump(); // the other pages did not ask for this state
      }
    }
  }

  /** Open the point of a relationship (or of one stage of its pipeline), on the port it had before when that is free. */
  async openPoint(relationshipId: string, stageId?: string): Promise<InterceptPoint> {
    this.available();
    const group = interceptGroup(this.opts.workspace(), relationshipId, stageId);
    checkTarget(group.target, this.allowHosts);
    const had = this.points.get(group.id);
    if (had?.listener) {
      had.group = group;
      return this.pointOf(group.id, had);
    }
    let opening = this.opening.get(group.id);
    if (!opening) {
      opening = this.open(group).finally(() => this.opening.delete(group.id));
      this.opening.set(group.id, opening);
    }
    return opening;
  }

  private async open(group: InterceptGroup): Promise<InterceptPoint> {
    const p: PointRec = { group, port: null, listener: null };
    // Nothing waits for these two, so an error that left them would end dp.
    const handlers = {
      request: (req: http.IncomingMessage, res: http.ServerResponse) => void this.arrive(p, req, res).catch(() => res.destroy()),
      upgrade: (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
        try {
          this.upgrade(p, req, socket, head);
        } catch {
          socket.destroy();
        }
      },
    };
    const wanted = this.saved[group.id]?.port ?? null;
    try {
      p.listener = await listen(wanted, handlers);
    } catch (e) {
      if (wanted === null || (e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw new ModelError(`The intercept point could not start: ${(e as Error).message}`);
      p.listener = await listen(null, handlers);
      p.error = `Port ${wanted} is in use, so the point has a new port. Update the setting of the calling service.`;
    }
    if (this.closed) {
      await closeListener(p.listener);
      this.available(); // says that the session is closed
    }
    p.port = p.listener.port;
    this.points.set(group.id, p);
    this.saved[group.id] = { port: p.port, relationshipId: group.relationshipId, ...(group.stageId ? { stageId: group.stageId } : {}) };
    this.changed();
    return this.pointOf(group.id, p);
  }

  /** The base URL of the open point between a caller and a target element, or null. Asking does not count as a testing page being open. */
  pointUrl(callerId: string, targetElementId: string): string | null {
    for (const p of this.points.values()) if (p.listener && !p.group.stageId && p.group.callerId === callerId && p.group.targetElementId === targetElementId) return p.listener.origin;
    return null;
  }

  /** Start every point whose port is remembered. Returns what could not start. */
  async startSaved(): Promise<string[]> {
    this.available();
    const failed: string[] = [];
    for (const [id, s] of Object.entries(this.saved)) {
      if (this.points.get(id)?.listener) continue;
      try {
        await this.openPoint(s.relationshipId, s.stageId);
      } catch (e) {
        failed.push(`${id}: ${(e as Error).message}`);
      }
    }
    return failed;
  }

  /** Close a point and forget its port. Calls paused at it are released unchanged. */
  async closePoint(id: string): Promise<void> {
    this.available();
    const p = this.points.get(id);
    if (!p && !this.saved[id]) throw new TestingError(404, "There is no such intercept point.");
    for (const r of this.recs) if (r.call.pointId === id) r.resolve?.({ do: "auto", note: "released: the intercept point was closed" });
    this.points.delete(id);
    delete this.saved[id];
    // Let the released calls finish before the listener's connections are cut.
    if (p?.listener) setTimeout(() => void closeListener(p.listener!), 250).unref();
    this.changed();
  }

  // ---------------------------------------------------------------- breakpoints, watches, options

  /** The whole list, as the page sends it. `by` is who sent it: theirs are the breakpoints that are new or not as they were. */
  setBreakpoints(list: unknown, by?: string): void {
    this.available();
    if (!Array.isArray(list) || list.length > MAX_BREAKPOINTS) throw new ModelError(`"breakpoints" must be a list of at most ${MAX_BREAKPOINTS} breakpoints.`);
    const ws = this.opts.workspace();
    const had = new Map(this.breakpoints.map(({ by: who, ...b }) => [JSON.stringify(b), who]));
    this.breakpoints = list.map((b) => {
      const clean = cleanBreakpoint(ws, b);
      const same = JSON.stringify(clean);
      return { ...clean, ...named(had.has(same) ? had.get(same) : by) };
    });
    this.changed();
  }

  setWatches(list: unknown): void {
    this.available();
    if (!Array.isArray(list) || list.length > MAX_WATCHES) throw new ModelError(`"watches" must be a list of at most ${MAX_WATCHES} fields.`);
    this.watches = list.map((w, i) => ({ id: isObj(w) && typeof w.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(w.id) ? w.id : `w${i + 1}`, field: cleanField(isObj(w) ? w.field : w) }));
    const fields = new Set(this.watches.map((w) => w.field));
    for (const r of this.recs) for (const m of [r.request, r.response]) m?.watchOnly(fields);
    this.changed();
  }

  /** Changes the options that are sent. All of them are checked first, so a wrong one changes nothing. */
  setOptions(o: unknown): void {
    this.available();
    if (!isObj(o)) throw new ModelError("Options are an object.");
    const next = { ...this.options };
    if (o.holdSeconds !== undefined) {
      if (typeof o.holdSeconds !== "number" || !(o.holdSeconds >= HOLD_SECONDS.min && o.holdSeconds <= HOLD_SECONDS.max)) throw new ModelError("A paused call is released after 10 to 600 seconds.");
      next.holdSeconds = Math.round(o.holdSeconds);
    }
    if (o.maxHeld !== undefined) {
      if (typeof o.maxHeld !== "number" || !Number.isInteger(o.maxHeld) || o.maxHeld < HELD_CALLS.min || o.maxHeld > HELD_CALLS.max)
        throw new ModelError("The number of calls that can be paused at once is a whole number from 1 to 200.");
      next.maxHeld = o.maxHeld;
    }
    if (o.logFile !== undefined) {
      if (typeof o.logFile !== "boolean") throw new ModelError("The log file is either on or off: true or false.");
      next.logFile = o.logFile;
    }
    if (next.logFile !== this.options.logFile) this.log = new TestingLog(this.opts.root); // a problem of before is not one of now
    this.options = next;
    this.changed();
  }

  /** Pause the next call that arrives (or the next reply), whatever the breakpoints say. */
  step(on = true, by?: string): void {
    this.available();
    this.stepping = on ? named(by) : null;
    this.bump();
  }

  clearCalls(): void {
    this.available();
    this.recs = this.recs.filter(underWay);
    this.bump();
  }

  // ---------------------------------------------------------------- a call arrives

  private upgrade(p: PointRec, req: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    // As for a request: only one that is addressed to the point, with a path only.
    if (!p.listener || !hostOk(req, p.listener.port) || !req.url?.startsWith("/")) return void socket.destroy();
    let target: URL;
    try {
      target = checkTarget(p.group.target, this.allowHosts);
    } catch {
      return void socket.destroy();
    }
    const r = this.add(p, target, { method: req.method ?? "GET", path: req.url, headers: headerPairs(req), body: NO_BODY });
    r.unread = true;
    this.finish(r, "passed", "not paused: a connection upgrade (WebSocket) is passed through");
    passUpgrade(req, socket, head, target, p.listener.origin, this.upstreamMs);
  }

  private add(p: PointRec, target: URL, request: RawMessage, resentFrom?: string): Rec {
    const method = (request.method ?? "GET").toUpperCase();
    const pathAndQuery = request.path ?? "/";
    let match: ReturnType<typeof matchCall> = { relationshipId: p.group.relationshipId, endpoint: null, suggested: null };
    try {
      match = matchCall(this.opts.workspace(), p.group, method, pathAndQuery);
    } catch {
      /* the model cannot be read just now: the call is put down to the point's relationship */
    }
    const trace = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/i.exec(request.headers.find(([k]) => k.toLowerCase() === "traceparent")?.[1] ?? "");
    const seq = ++this.seq;
    const kept = new KeptMessage(request);
    const rec: Rec = {
      call: {
        id: `c${seq}`,
        seq,
        pointId: p.group.id,
        relationshipId: match.relationshipId,
        ...(p.group.stageId ? { stageId: p.group.stageId } : {}),
        method,
        path: kept.path ?? "/",
        endpoint: match.endpoint,
        suggested: match.suggested,
        state: "forwarded",
        start: this.now(),
        durationMs: null,
        status: null,
        traceId: trace ? trace[1]!.toLowerCase() : null,
        ...(resentFrom ? { resentFrom } : {}),
        edited: false,
        acts: [],
      },
      target,
      self: p.listener?.origin ?? `http://127.0.0.1:${p.port ?? 0}`,
      request: kept,
      response: null,
      dropped: false,
      unread: false,
    };
    this.recs.push(rec);
    this.trim();
    this.bump();
    return rec;
  }

  /**
   * Keep the log within its limits: the oldest finished calls go first, then the oldest bodies. A call that is under way keeps its own.
   * Headers stay: all of them together are less than the limit, because Node takes at most 16 KB of them in a message, from a caller or a target.
   */
  private trim(): void {
    while (this.recs.length > MAX_CALLS) {
      const i = this.recs.findIndex((r) => !underWay(r));
      if (i < 0) break;
      this.recs.splice(i, 1);
    }
    let total = this.recs.reduce((n, r) => n + sizeOf(r), 0);
    for (const r of this.recs) {
      if (total <= MAX_LOG_BYTES) break;
      if (!(r.request.bytes || r.response?.bytes) || underWay(r)) continue;
      const before = sizeOf(r);
      const fields = this.watches.map((w) => w.field);
      r.request.drop(fields);
      r.response?.drop(fields);
      r.dropped = true;
      total -= before - sizeOf(r);
    }
  }

  /** The call is over. Only the first word on that counts: a connection can break after its end. */
  private finish(r: Rec, state: TestCall["state"], note?: string): void {
    if (!underWay(r)) return;
    r.call.state = state;
    r.call.durationMs = this.now() - r.call.start;
    if (note) addNote(r.call, note);
    delete r.call.heldUntil;
    this.trim();
    // Once the session is closed its project can be gone, and the file would bring `.dp/` back.
    if (this.options.logFile && !this.closed) this.log.write(r.call);
    this.bump();
  }

  private act(r: Rec, what: TestCallAct["do"], who: Asked, message?: TestCallAct["message"]): void {
    r.call.acts.push({ do: what, at: this.now(), ...named(who.by), ...(message ? { message } : {}) });
  }

  private async arrive(p: PointRec, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!p.listener || !hostOk(req, p.listener.port)) return plain(res, 403, "This intercept point only answers requests addressed to it on this machine.", "refused");
    // A request line that names another address ("GET http://other/…") is not a call to this target.
    if (!req.url?.startsWith("/")) return plain(res, 400, "An intercept point takes requests with a path only.", "refused");
    let target: URL;
    try {
      target = checkTarget(p.group.target, this.allowHosts);
    } catch (e) {
      return plain(res, 502, `dP does not forward this call: ${(e as Error).message}`, "refused");
    }
    const head: RawMessage = { method: req.method ?? "GET", path: req.url ?? "/", headers: headerPairs(req), body: NO_BODY };
    const encoded = req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity";
    let why = "";
    if (req.method === "OPTIONS" && req.headers["access-control-request-method"]) why = "not paused: a browser's preflight request is passed through";
    else if (encoded) why = "not paused: a compressed request body is passed through";
    else if (Number(req.headers["content-length"] ?? 0) > MAX_HELD_BYTES) why = REQUEST_TOO_LARGE;
    let first: Buffer[] = [];
    if (!why) {
      try {
        const read = await readBody(req);
        if (read.complete)
          head.body = Buffer.concat(read.chunks.splice(0)); // the parts go: a paused call would hold its body twice
        else {
          first = read.chunks;
          why = REQUEST_TOO_LARGE;
        }
      } catch {
        return void res.destroy();
      }
    }
    const rec = this.add(p, target, head);
    const client = { req, res };
    await this.guard(rec, client, why ? this.passThrough(rec, client, first, why) : this.run(rec, client, true));
  }

  /** Wait for what is done with a call. An error that nobody expected ends this call and nothing else: its caller is not left waiting, and dp stays up. */
  private async guard(rec: Rec, client: Client | null, work: Promise<void>): Promise<void> {
    try {
      await work;
    } catch (e) {
      // Its kind only: the text of an error can hold a part of the call.
      logError(`System Testing ended the call ${rec.call.id} because of an unexpected error (${e instanceof Error ? e.name : typeof e}).`);
      client?.res.destroy();
      delete rec.resolve;
      this.held = this.held.filter((id) => id !== rec.call.id);
      this.finish(rec, "failed", BROKE);
    }
  }

  /** A call that cannot be held: forwarded as it arrives, its reply sent back as it arrives. */
  private async passThrough(rec: Rec, client: Client, first: Buffer[], note: string): Promise<void> {
    rec.unread = true;
    addNote(rec.call, note);
    try {
      const back = await this.reach(rec, { ...rec.request.raw, body: Buffer.concat(first) }, client.req);
      rec.call.status = back.statusCode ?? null;
      this.passReply(rec, client, back, [], "passed");
    } catch (e) {
      this.unreachable(rec, client, e as Error);
    }
  }

  /** A reply that is not held, sent back as it arrives. The call is over when the reply is, or when its caller leaves (an event stream has no other end). */
  private passReply(rec: Rec, client: Client | null, back: http.IncomingMessage, first: Buffer[], state: "passed" | "done"): void {
    if (!client) {
      // Sent again: nobody is there to pass it on to, and it may never end.
      this.finish(rec, state);
      return void back.destroy();
    }
    this.bump(); // its status and its note: the next word on it may be hours away
    back.on("end", () => this.finish(rec, state));
    back.on("error", () => this.finish(rec, "failed", "the reply broke off"));
    const left = () => {
      if (client.res.writableFinished) return;
      this.finish(rec, state, CALLER_LEFT);
      back.destroy();
    };
    if (client.res.destroyed) return left();
    client.res.on("close", left);
    pipeBack(client.res, back, first, rec.target, rec.self);
  }

  /**
   * Send a call on to its target. While dp holds another call, and for the target's usual time after that, the target may be waiting
   * for that very call (two open points in a row): it gets more time, so that a person has the time dp says they have.
   */
  private reach(rec: Rec, msg: RawMessage, rest: http.IncomingMessage | null = null): Promise<http.IncomingMessage> {
    return send(rec.target, msg, rec.self, rest, { timeoutMs: this.upstreamMs, mayWait: () => this.held.length > 0 || Date.now() - this.freedAt < this.upstreamMs });
  }

  private unreachable(rec: Rec, client: Client | null, e: Error): void {
    const why = e instanceof UpstreamError ? e.why : "unreachable";
    const status = why === "timeout" ? 504 : 502;
    const answered = why === "wrong answer";
    if (client) {
      const text = answered ? `dP cannot pass on the answer of ${rec.target.origin}` : `dP could not reach ${rec.target.origin}`;
      plain(client.res, status, `${text}: ${e.message}`, why === "timeout" ? "timeout" : "unreachable");
    }
    rec.call.status = status;
    this.finish(rec, "failed", `${answered ? "the target's answer cannot be passed on" : "the target did not answer"}: ${e.message}`);
  }

  /** The breakpoint that stops the call here, or null. */
  private hit(rec: Rec, phase: "request" | "response"): Breakpoint | null {
    if (!this.breakpoints.some((b) => b.enabled)) return null;
    let ws: Workspace;
    try {
      ws = this.opts.workspace();
    } catch {
      return null;
    }
    // At a reply only the method, the path and the query are the request's, so its body is not read again.
    const request = phase === "request" ? rec.request.shown() : maskMessage({ ...rec.request.raw, body: NO_BODY });
    const response = phase === "response" ? (rec.response?.shown() ?? null) : null;
    return this.breakpoints.find((b) => breakpointHits(ws, b, rec.call, phase, request, response)) ?? null;
  }

  /** Why the call is to pause here, or null: a breakpoint, else who asked for the reply of this call, else who asked for the next pause. */
  private causeOf(rec: Rec, phase: "request" | "response", asked: Asked | null): Cause | null {
    const breakpoint = this.hit(rec, phase);
    return breakpoint ? { breakpoint, ...named(breakpoint.by) } : (asked ?? this.stepping);
  }

  /** Whether a call that should pause can. Otherwise it goes on, and its note says why. */
  private mayHold(rec: Rec): boolean {
    const why = this.whyNotHold(rec);
    if (why) addNote(rec.call, `not paused: ${why}`);
    return !why;
  }

  private whyNotHold(rec: Rec): string {
    if (!this.present()) return "no testing page open";
    if (this.held.length >= this.options.maxHeld) return `paused-call limit reached (${this.options.maxHeld})`;
    const bytes = this.recs.reduce((n, r) => n + (r.resolve ? sizeOf(r) : 0), sizeOf(rec));
    return bytes > MAX_LOG_BYTES ? `the paused calls already hold ${MAX_LOG_BYTES / 1_000_000} MB of bodies` : "";
  }

  private hold(rec: Rec, state: "held-request" | "held-response", cause: Cause, client: Client | null): Promise<Resolution> {
    const { holdSeconds } = this.options;
    const ms = holdSeconds * 1000;
    rec.call.state = state;
    rec.call.heldUntil = this.now() + ms;
    if (cause.breakpoint) rec.call.breakpointId = cause.breakpoint.id;
    else delete rec.call.breakpointId;
    rec.call.acts.push({ do: "paused", at: this.now(), ...named(cause.by), ...(cause.breakpoint ? { breakpoint: true } : {}) });
    this.held.push(rec.call.id);
    this.stepping = null;
    this.trim();
    this.sweep ??= setInterval(() => this.releaseIfAlone(), Math.min(3000, this.presenceMs)).unref();
    return new Promise<Resolution>((resolve) => {
      const onClose = () => !client?.res.writableEnded && rec.resolve?.({ do: "gone" });
      const timer = setTimeout(() => rec.resolve?.({ do: "auto", note: `released automatically after ${holdSeconds} seconds` }), ms);
      timer.unref();
      client?.res.on("close", onClose);
      rec.resolve = (r) => {
        clearTimeout(timer);
        client?.res.off("close", onClose);
        delete rec.resolve;
        delete rec.call.heldUntil;
        this.held = this.held.filter((id) => id !== rec.call.id);
        this.freedAt = Date.now();
        if (!this.held.length && this.sweep) {
          clearInterval(this.sweep);
          this.sweep = null;
        }
        this.bump(true);
        resolve(r);
      };
      this.bump(true);
    });
  }

  private releaseIfAlone(): void {
    if (this.present()) return;
    for (const r of this.recs) r.resolve?.({ do: "auto", note: "released: no testing page is open" });
  }

  /** Take one call from its request to its reply, pausing where a breakpoint, a step or the person asks. `client` null: a resent call, whose reply only goes to the log. */
  private async run(rec: Rec, client: Client | null, pauseRequest: boolean): Promise<void> {
    let pauseReply: Asked | null = null;
    const cause = pauseRequest ? this.causeOf(rec, "request", null) : null;
    if (cause && this.mayHold(rec)) {
      const r = await this.hold(rec, "held-request", cause, client);
      if (await this.settle(rec, client, r)) return;
      if (r.do === "continue") pauseReply = r.pauseOnReply;
    }

    let back: http.IncomingMessage;
    try {
      back = await this.reach(rec, rec.request.raw);
    } catch (e) {
      return this.unreachable(rec, client, e as Error);
    }
    rec.call.status = back.statusCode ?? null;
    const head: RawMessage = { status: back.statusCode ?? 502, headers: headerPairs(back), body: NO_BODY };
    const type = String(back.headers["content-type"] ?? "");
    let why = "";
    if (/text\/event-stream/i.test(type)) why = "the reply was not paused: an event stream is passed through";
    else if (Number(back.headers["content-length"] ?? 0) > MAX_HELD_BYTES) why = REPLY_TOO_LARGE;
    let first: Buffer[] = [];
    if (!why) {
      try {
        const read = await readBody(back);
        if (read.complete)
          head.body = Buffer.concat(read.chunks.splice(0)); // the parts go: a paused call would hold its body twice
        else {
          first = read.chunks;
          why = REPLY_TOO_LARGE;
        }
      } catch {
        client?.res.destroy();
        return this.finish(rec, "failed", "the reply broke off");
      }
    }
    rec.response = new KeptMessage(head);
    if (why) {
      addNote(rec.call, why);
      return this.passReply(rec, client, back, first, "done");
    }
    // Nobody waits for it any more: there is nothing to pause.
    if (client?.res.destroyed) return this.finish(rec, "done", CALLER_LEFT);

    const replyCause = this.causeOf(rec, "response", pauseReply);
    if (replyCause && this.mayHold(rec)) {
      const r = await this.hold(rec, "held-response", replyCause, client);
      if (await this.settle(rec, client, r)) return;
    }
    const { raw } = rec.response;
    if (client) reply(client.res, raw, rec.target, rec.self);
    rec.call.status = raw.status ?? rec.call.status;
    this.finish(rec, "done");
  }

  /** Apply how a paused call goes on. True: the call ended here (dropped, answered by a person, or the caller left). */
  private async settle(rec: Rec, client: Client | null, r: Resolution): Promise<boolean> {
    const wasReply = rec.call.state === "held-response";
    rec.call.state = "forwarded"; // nobody can release it any more, also while an answer waits for its delay
    switch (r.do) {
      case "gone":
        this.finish(rec, "failed", "the caller gave up while the call was paused");
        return true;
      case "drop":
        client?.res.destroy();
        this.finish(rec, "dropped");
        return true;
      case "reply":
        rec.call.edited = true;
        if (r.delayMs) await new Promise((res) => setTimeout(res, r.delayMs).unref());
        rec.response = new KeptMessage(r.message);
        rec.call.status = r.message.status ?? null;
        if (client) reply(client.res, r.message, rec.target, rec.self);
        this.finish(rec, "replied");
        return true;
      case "auto":
        addNote(rec.call, r.note);
        return false;
      case "continue":
        if (r.message) {
          rec.call.edited = true;
          if (wasReply) rec.response = new KeptMessage(r.message);
          else {
            rec.request = new KeptMessage(r.message);
            rec.call.method = (r.message.method ?? rec.call.method).toUpperCase();
            rec.call.path = rec.request.path ?? "/";
          }
        }
        if (r.step) this.stepping = r.step;
        return false;
      default: {
        const never: never = r;
        return never;
      }
    }
  }

  // ---------------------------------------------------------------- what a person does with a call

  /** Release a paused call; `by` is who does. Refused (409) when someone else already did. */
  release(id: string, action: ReleaseAction, by?: string): void {
    this.available();
    const rec = this.rec(id);
    if (!rec.resolve) throw new TestingError(409, "This call is no longer paused: it was released already.");
    const who = named(by);
    const atReply = rec.call.state === "held-response";
    switch (action.do) {
      case "drop":
        this.act(rec, "dropped", who);
        return rec.resolve({ do: "drop" });
      case "reply": {
        const status = Number(action.status);
        if (!Number.isInteger(status) || status < 100 || status > 599) throw new ModelError("A status is a number from 100 to 599.");
        const delayMs = Math.min(Math.max(Number(action.delayMs ?? 0) || 0, 0), MAX_REPLY_DELAY_MS);
        const headers = pairs(action.headers ?? [["Content-Type", "application/json"]]);
        for (const [k, v] of headers) {
          if (v === MASK && secretHeader(k)) throw new ModelError(`Type a value for the header ${k}: a reply you write has no hidden values.`);
          checkHeader(k, v);
        }
        this.act(rec, "answered", who);
        return rec.resolve({ do: "reply", message: { status, headers, body: Buffer.from(String(action.body ?? ""), "utf-8") }, delayMs });
      }
      case "continue": {
        if (atReply) throw new ModelError("This call is paused at its reply: continue the reply, answer it yourself or drop it.");
        const { message, edited } = changed(rec.request.raw, action.request);
        if (edited) this.act(rec, "changed", who, "request");
        this.act(rec, "released", who);
        return rec.resolve({ do: "continue", message: edited ? message : null, pauseOnReply: action.pauseOnReply === true ? who : null, step: action.step === true ? who : null });
      }
      case "continue-response": {
        if (!atReply || !rec.response) throw new ModelError("This call is paused at its request, not at its reply.");
        const { message, edited } = changed(rec.response.raw, action.response);
        if (edited) this.act(rec, "changed", who, "reply");
        this.act(rec, "released", who);
        return rec.resolve({ do: "continue", message: edited ? message : null, pauseOnReply: null, step: action.step === true ? who : null });
      }
      default:
        throw new ModelError('"do" must be continue, continue-response, drop or reply.');
    }
  }

  /** Release every paused call unchanged. */
  releaseAll(by?: string): void {
    this.available();
    for (const id of [...this.held]) {
      const rec = this.rec(id);
      this.release(id, rec.call.state === "held-response" ? { do: "continue-response" } : { do: "continue" }, by);
    }
  }

  /** Send a logged request again (changed when `edit` is given). Its reply goes to the run log only. Returns the new call's ID. */
  resend(id: string, edit: unknown, by?: string): string {
    this.available();
    const orig = this.rec(id);
    if (orig.dropped) throw new TestingError(409, "This call's body is no longer kept, so it cannot be sent again.");
    if (orig.unread) throw new TestingError(409, "This call was passed through without being read, so it cannot be sent again.");
    const p = this.points.get(orig.call.pointId);
    if (!p?.listener) throw new TestingError(409, "Its intercept point is closed. Open the point again first.");
    const target = checkTarget(p.group.target, this.allowHosts);
    const { message, edited } = changed(orig.request.raw, edit);
    const rec = this.add(p, target, message, orig.call.id);
    // A request that a person typed stays one when it is sent again without a new change.
    const typed = edited || orig.call.acts.some((a) => a.message === "request");
    rec.call.edited = typed;
    this.act(rec, "resent", named(by), typed ? "request" : undefined);
    void this.guard(rec, null, this.run(rec, null, false));
    return rec.call.id;
  }

  /** Close every point and let every paused call and waiting page go. */
  async close(): Promise<void> {
    this.closed = true;
    for (const r of this.recs) r.resolve?.({ do: "auto", note: "released: dP is stopping" });
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    this.hush();
    for (const w of [...this.waiters]) w();
    const open = [...this.points.values()].flatMap((p) => (p.listener ? [p.listener] : []));
    this.points.clear();
    await Promise.all(open.map(closeListener));
  }
}

/** A number of the session's file: whole and within its range, the default when it is none. */
function clamp(v: unknown, { min, max }: { min: number; max: number }, otherwise: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(Math.round(v), min), max) : otherwise;
}

const isPort = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 65535;

/** Headers as a person sends them. What is in them is checked once their hidden values are back (`checkHeader`). */
function pairs(v: unknown): [string, string][] {
  if (!Array.isArray(v) || v.length > 200) throw new ModelError("Headers are a list of [name, value] pairs.");
  return v.map((h) => {
    if (!Array.isArray(h) || typeof h[0] !== "string" || typeof h[1] !== "string") throw new ModelError("Headers are a list of [name, value] pairs.");
    return [h[0], h[1]];
  });
}

/** The message after a client's edit. Without one it is as it was, and its body is not read: all paused calls are released at once this way. */
const changed = (raw: RawMessage, edit: unknown): ReturnType<typeof mergeMasked> => (edit === undefined || edit === null ? { message: raw, edited: false } : mergeMasked(raw, cleanEdit(edit)));

/** The parts of a message a client may send as an edit; anything else is dropped. */
function cleanEdit(v: unknown): Partial<CallMessage> {
  if (!isObj(v)) throw new ModelError("An edit is an object with method, path, status, headers or body.");
  const out: Partial<CallMessage> = {};
  if (typeof v.method === "string") out.method = v.method.trim();
  if (typeof v.path === "string") out.path = v.path.trim();
  if (typeof v.status === "number") out.status = v.status;
  if (v.headers !== undefined) out.headers = pairs(v.headers);
  if (typeof v.body === "string") {
    if (Buffer.byteLength(v.body, "utf-8") > MAX_HELD_BYTES) throw new ModelError("A body is at most 1 MB.");
    out.body = v.body;
  }
  return out;
}

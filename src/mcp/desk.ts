/**
 * Between the tools of `dp mcp` and dp (Wave 36, PRO-12): which projects there are, whether the agent may use one now, and the one way to ask
 * (`Seat.ask`). It runs dp's own app in this process, with `agent` set, and calls its routes. So what the agent may see and do is decided
 * where it is decided for a person: by the routes and their permission check. Nothing in src/mcp/ reads a model by itself.
 *
 * Before each request, so that a change made while the server runs counts at once, and in this order:
 *
 * 1. whom the agent acts as and its role there (`AgentAuth.here`);
 * 2. "Use an LLM" in the BMO settings (those of the hub, in a hub): what an agent asks for goes to an LLM;
 * 3. the OK of a person for this project and this identity on this computer (`mcpAccepted`), with the role and the code folder of now.
 *
 * `openDesk` refuses only what no later change can heal, because an AI app says no more of a server that ends than that it failed. All else
 * is said by the tools (`Refused`), the app that cannot be built included: it is built at the first call, and tried again at the next.
 *
 * A change (`Seat.write`) is stopped before it is sent, or not at all. When the AI app takes its call back before that, or the server is told to
 * end, nothing is written. After that nobody stops it. dp makes the change and writes it in one go, without letting anything else in this process
 * run, so the end of the process (serve.ts) comes before it or after it and never in the middle.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Hono } from "hono";
import { LLM_OFF, requireLlmOn } from "../assistant/settings.js";
import { codeAnswer, lookOnce } from "../core/codeFolder.js";
import { keyDir } from "../core/credentials.js";
import { mcpAccepted, mcpWanted, type AgentIdentity, type McpWanted } from "../core/mcpAccept.js";
import { ModelError } from "../core/modelEdits.js";
import { ARCH_DIR, WORKSPACE_FILE } from "../core/project.js";
import { realLoose } from "../core/util.js";
import { AgentAuth } from "../server/agentAuth.js";
import { buildApp } from "../server/app.js";
import type { Auth } from "../server/auth.js";
import { codeFromHub, createHubApp, HUB_FILE, HubError, hubFolderOf, idInHub, readHubFile, type Hub } from "../server/hub.js";
import type { RoleDef } from "../shared/permissions.js";
import type { AppState, BatchAnswer, ChangesResponse, CodingPlan, Decision, FindingsResponse, FindResponse } from "../shared/types.js";
import { projectsText, reasonText } from "./answers.js";
import * as texts from "./texts.js";

/** Why the agent does not get what it asked for. The message is for the agent, which tells the person. */
export class Refused extends Error {}
/** dp's app did not do what it was asked. `said`: what the route said, with a line for each reason; null when something broke in dp. */
export class NoAnswer extends Refused {
  constructor(
    readonly status: number,
    readonly said: string | null,
    sentence: string = texts.NOT_ANSWERED,
  ) {
    super(said === null ? texts.UNEXPECTED : reasonText(sentence, said));
  }
}
/** `dp mcp` cannot run like this, whatever changes later. The message is for the person at the terminal. */
export class CannotServe extends Error {}
/** dp's app could not be built. `cause`: why, for the log and for the person at the terminal; it can name folders and hold a piece of a file. */
export class CannotOpen extends Refused {
  constructor(cause: unknown) {
    super(texts.CANNOT_OPEN, { cause });
  }
}

export interface DeskOptions {
  /** The folder of the project, or with `hub` that of the hub. */
  dir: string;
  hub: boolean;
  agent: AgentIdentity;
  /** The file given with --users; null: the folder's own. */
  usersFile: string | null;
  /** The folder given with --code-root; null: the project's own. Not in a hub. */
  codeRoot: string | null;
}

/** A project that can be asked about. `id`: in a hub, null for a single project. `name` is a text of the project. */
export interface Place {
  id: string | null;
  name: string;
  root: string;
}

/** What the agent has in a project now: no access and why, or its role, what an OK is asked for, and whether there is one. */
export type Standing = { no: string } | { role: RoleDef; wanted: McpWanted; ok: "ok" | "none" | "changed" };

/** What the tools ask, by the keys of ROUTE_RULES, and what dp answers (src/shared/types.ts). `GET /api/context` is asked for as text. */
interface Answers {
  "GET /api/state": AppState;
  "GET /api/find": FindResponse;
  "GET /api/findings": FindingsResponse;
  "GET /api/changes": ChangesResponse;
  "GET /api/decisions/:id": Omit<Decision, "raw">;
  "GET /api/drafts/:id/plan": CodingPlan;
}

/** What the tool that proposes sends, and what dp answers. Both only ever change a draft. */
interface Changes {
  /** Always with `operations`, so the answer says what they did. */
  "POST /api/drafts": { id: string } & BatchAnswer;
  /** Only with a draft (`Question.draft`). */
  "POST /api/edits": BatchAnswer;
}

export interface Question {
  /** What stands for `:id` in the route. */
  id?: string;
  query?: Readonly<Record<string, string | undefined>>;
  /** The ID of a draft, from the list in `AppState`: the version that is asked about. Without it: the main model. */
  draft?: string;
  /** What that version is compared with. */
  compare?: "main" | "base";
}

/** dp's app, once it is built. */
interface Opened {
  app: Hono;
  auth: AgentAuth;
  /** The folder with the BMO settings. */
  settings: string;
  places: () => Place[];
  /** The code folder that the app reads for a project, null when it reads none. */
  codeOf: (place: Place) => string | null;
}

/** Only a server that was built for an agent has its rules. */
function agentAuthOf(auth: Auth): AgentAuth {
  if (!(auth instanceof AgentAuth)) throw new Error("The app was not built for an agent.");
  return auth;
}

function openProject({ dir, agent, usersFile, codeRoot }: DeskOptions): Opened {
  // A project that a hub lists is refused before this, so no hub names a code folder for it.
  const { app, ctx } = buildApp(dir, { agent, usersFile, codeRoot });
  const place: Place = { id: null, name: path.basename(dir), root: dir };
  return { app, auth: agentAuthOf(ctx.auth), settings: ctx.credentials.root, places: () => [place], codeOf: () => ctx.project.codeRoot };
}

function openHub({ dir, agent, usersFile }: DeskOptions): Opened {
  const { app, hub } = createHubApp(dir, { agent, usersFile });
  return {
    app,
    auth: agentAuthOf(hub.auth),
    settings: hub.credentials.root,
    places: () => hub.entries().map(({ id, name, root }) => ({ id, name: name || id, root })),
    codeOf: (place) => codeInHub(hub, place),
  };
}

/** The code folder that `hub.json` gives a project now. When it differs from the one that a loaded project still reads, it has no OK either. */
function codeInHub(hub: Hub, { id, root }: Place): string | null {
  const code = codeAnswer(lookOnce({ dir: hub.dir, usersFile: hub.auth.file, file: readHubFile(hub.dir) }), id ?? "");
  return code.kind === "own" ? root : code.kind === "folder" ? code.real : null;
}

/** The command `dp mcp` or one of those below it, for the same folder and the same identity. */
const commandFor = (o: DeskOptions, sub: readonly string[], more: readonly string[] = []): string => texts.commandLine(["dp", "mcp", ...sub, ...serveArgs(o), ...more]);

/** What `dp mcp` is started with for these options, from any folder. */
export const serveArgs = (o: DeskOptions): string[] => [
  ...(o.hub ? ["--hub"] : []),
  path.resolve(o.dir),
  ...texts.identityArgs(o.agent),
  ...(o.usersFile === null ? [] : ["--users", path.resolve(o.usersFile)]),
  ...(o.codeRoot === null ? [] : ["--code-root", path.resolve(o.codeRoot)]),
];

const isFile = (file: string): boolean => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;

/** Why a project that a hub lists is not opened by itself, with the command for the hub; `sub`: the one below `dp mcp` that was asked for. */
function toTheHub(o: DeskOptions, sub: readonly string[]): string | null {
  const hub = hubFolderOf(o.dir);
  const id = idInHub(o.dir);
  return hub === null ? null : commandFor({ ...o, dir: hub, hub: true, codeRoot: null }, sub, sub.length && id !== null ? ["--project", id] : []);
}

/** The desk for these options, or a CannotServe. `log`: a line for the person, on standard error. `sub`: the command below `dp mcp` that asks. */
export function openDesk(given: DeskOptions, log: (line: string, err?: unknown) => void, sub: readonly string[] = []): Desk {
  const o = { ...given, dir: path.resolve(given.dir) };
  if (o.hub) {
    if (o.codeRoot !== null) throw new CannotServe(texts.NO_CODE_ROOT_IN_HUB);
    if (!isFile(path.join(o.dir, HUB_FILE))) throw new CannotServe(texts.noHub(o.dir));
    return new Desk(o, log);
  }
  const instead = toTheHub(o, sub);
  if (instead !== null) throw new CannotServe(texts.listedInHub(instead));
  if (!isFile(path.join(o.dir, ARCH_DIR, WORKSPACE_FILE)))
    throw new CannotServe(isFile(path.join(o.dir, HUB_FILE)) ? texts.isHub(commandFor({ ...o, hub: true, codeRoot: null }, sub)) : texts.noModel(o.dir));
  return new Desk(o, log);
}

export class Desk {
  private opened: Opened | null = null;

  constructor(
    readonly options: DeskOptions,
    private readonly log: (line: string, err?: unknown) => void,
  ) {}

  /** Whether the tools take the ID of a project. */
  get isHub(): boolean {
    return this.options.hub;
  }

  /** Whether the agent only reads, whatever a role allows: it was started without one. */
  get onlyReads(): boolean {
    return "reader" in this.options.agent;
  }

  /** What a person types to let the agent act as a role. */
  get asRole(): string {
    return `${commandFor({ ...this.options, agent: { reader: true } }, ["accept"])} --as ROLE`;
  }

  /** Something that nobody should have to look for in an answer. */
  report(err: unknown): void {
    this.log("dp mcp:", err);
  }

  private open(): Opened {
    if (this.opened) return this.opened;
    try {
      return (this.opened = this.options.hub ? openHub(this.options) : openProject(this.options));
    } catch (e) {
      throw new CannotOpen(e);
    }
  }

  /** Every project, whoever may open it: for the person at the terminal, never for an answer. */
  places(): Place[] {
    return this.open().places();
  }

  /** What the agent has in `place` now. A ModelError when the record of the OKs cannot be used. */
  standing(place: Place): Standing {
    const { auth, codeOf } = this.open();
    const at = auth.here(place.id, place.root);
    if ("no" in at) return at;
    const wanted = mcpWanted(this.options.agent, { role: at.role, usersFile: auth.file, code: codeOf(place) });
    return { role: at.role, wanted, ok: mcpAccepted(place.root, wanted) };
  }

  /** Whether "Use an LLM" is on. A ModelError when the settings cannot be read. */
  isLlmOn(): boolean {
    try {
      requireLlmOn(this.open().settings);
      return true;
    } catch (e) {
      if (e instanceof ModelError && e.message === LLM_OFF) return false;
      throw e;
    }
  }

  private acceptCommand(place?: Place): string {
    return commandFor(this.options, ["accept"], place && place.id !== null ? ["--project", place.id] : []);
  }

  /** A single project that a hub took in after the start is under the rules of the hub. */
  private needOutsideHub(): void {
    const instead = toTheHub(this.options, []);
    if (instead !== null) throw new Refused(texts.inHubNow(instead));
    if (codeFromHub(this.options.dir).note !== null) throw new Refused(texts.HUB_UNREAD);
  }

  private needLlm(): void {
    let on: boolean;
    try {
      on = this.isLlmOn();
    } catch (e) {
      if (!(e instanceof ModelError)) throw e;
      this.report(e);
      throw new Refused(texts.NO_LLM_SETTINGS);
    }
    if (!on) throw new Refused(texts.LLM_IS_OFF);
  }

  private standingFor(place: Place): Standing {
    try {
      return this.standing(place);
    } catch (e) {
      if (e instanceof HubError) throw new CannotOpen(e);
      if (!(e instanceof ModelError)) throw e;
      throw new Refused(texts.badRecord(e.message));
    }
  }

  /** Refuse unless the agent may use `place` now. */
  need(place: Place): void {
    if (!this.options.hub) this.needOutsideHub();
    const { auth } = this.open();
    const at = auth.here(place.id, place.root);
    if ("no" in at) throw new Refused(at.no);
    this.needLlm();
    const now = this.standingFor(place);
    if ("no" in now) throw new Refused(now.no);
    if (now.ok !== "ok") throw new Refused((now.ok === "none" ? texts.noOk : texts.okChanged)(this.acceptCommand(place)));
  }

  /** The place at which a tool asks, in the project it names. Refused when the agent may not use it. */
  seat(project: string | undefined, signal?: AbortSignal): Seat {
    const place = this.options.hub ? this.chosen(project) : this.places()[0];
    if (!place) throw new Refused(texts.CANNOT_OPEN);
    this.need(place);
    return new Seat(this, place, signal);
  }

  /** The project of the hub that a call is about. A person must not learn here of a project that they cannot open, so nothing says that there is one. */
  private chosen(project: string | undefined): Place {
    const no = this.open().auth.refusal();
    if (no) throw new Refused(no.detail);
    this.needLlm();
    const { agent } = this.options;
    const all = this.places().map((place) => ({ place, at: this.standingFor(place) }));
    const open = all.filter(({ at }) => "role" in at);
    const usable = open.flatMap(({ place, at }) => ("ok" in at && at.ok === "ok" ? [place] : []));
    if (project !== undefined) {
      // One that a person cannot open reads as one that is not there. An agent that works for nobody hears why.
      const found = ("user" in agent ? open : all).find(({ place }) => place.id === project);
      if (found) return found.place;
      throw new Refused([texts.NO_SUCH_PROJECT, ...(usable.length ? [texts.CAN_USE, projectsText(usable)] : [])].join("\n\n"));
    }
    const [first] = usable;
    if (!first) throw new Refused(open.length ? texts.noOkInHub(open.length, this.acceptCommand()) : texts.NO_PROJECT_OPEN);
    if (usable.length === 1) return first;
    const more = open.length - usable.length;
    throw new Refused([texts.WHICH_PROJECT, projectsText(usable), ...(more ? [texts.moreInHub(more, this.acceptCommand())] : [])].join("\n\n"));
  }

  /** One request to dp's app. With `body` it is a change, which nothing stops once it is sent (see above). */
  async request(place: Place, route: string, q: Question & { body?: object }, signal?: AbortSignal): Promise<Response> {
    if (signal?.aborted) throw new Refused(texts.STOPPED);
    this.need(place);
    const [method = "GET", pattern = ""] = route.split(" ");
    const query = new URLSearchParams(Object.entries(q.query ?? {}).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])));
    const headers: Record<string, string> = {
      ...(place.id === null ? {} : { "X-DP-Project": place.id }),
      ...(q.draft === undefined ? {} : { "X-DP-Model": `draft:${q.draft}` }),
      ...(q.compare === undefined ? {} : { "X-DP-Compare": q.compare }),
      ...(q.body === undefined ? {} : { "Content-Type": "application/json" }),
    };
    const sent = q.body === undefined ? { signal } : { body: JSON.stringify(q.body) };
    const res = await this.open().app.request(`${pattern.replace(":id", encodeURIComponent(q.id ?? ""))}?${query}`, { method, headers, ...sent });
    if (signal?.aborted && q.body === undefined) throw new Refused(texts.STOPPED);
    if (res.ok) return res;
    // What broke in dp is in the log already, with its stack.
    throw new NoAnswer(res.status, res.status >= 500 && res.status !== 503 ? null : await this.detailOf(res, place));
  }

  /** dp's own sentence, without a place on this computer in it. */
  private async detailOf(res: Response, place: Place): Promise<string | null> {
    const body: unknown = await res.json().catch(() => null);
    return typeof body === "object" && body !== null && "detail" in body && typeof body.detail === "string" ? this.withoutPlaces(body.detail, place) : null;
  }

  private withoutPlaces(text: string, place: Place): string {
    const { auth, codeOf } = this.open();
    // The first name of a place counts: most projects are their own code folder, and what dp says of files is mostly about those of the project.
    const names: [string | null, string][] = [
      [auth.file, "the users file"],
      [place.root, "the project folder"],
      [codeOf(place), "the code folder"],
      [this.options.dir, this.options.hub ? "the folder of the hub" : "the project folder"],
      [keyDir(), "dp's own folder"],
      [os.homedir(), "the home folder"],
    ];
    return names
      .flatMap(([at, name]) => (at === null ? [] : [...new Set([at, realLoose(at)])].map((p) => ({ p, name }))))
      .filter(({ p }) => p !== path.parse(p).root)
      .sort((a, b) => b.p.length - a.p.length)
      .reduce((said, { p, name }) => said.replaceAll(p, name), text);
  }
}

/** A project that the agent may use, for one call of a tool. Each question is checked again (`Desk.need`). */
export class Seat {
  constructor(
    private readonly desk: Desk,
    readonly place: Place,
    private readonly signal?: AbortSignal,
  ) {}

  /** Whether the project still has a model. Somebody can take its files away while the server runs. */
  get hasModel(): boolean {
    return isFile(path.join(this.place.root, ARCH_DIR, WORKSPACE_FILE));
  }

  /** What dp answers to a question. A `Refused` with dp's own sentence when it refuses. */
  async ask<R extends keyof Answers>(route: R, q: Question = {}): Promise<Answers[R]> {
    const res = await this.desk.request(this.place, route, q, this.signal);
    // dp's own answer, made in this process: `Answers` has the type that its route is checked against.
    return (await res.json()) as Answers[R];
  }

  /** Let dp change a draft, and hear what that did. A `NoAnswer` when it refuses: nothing was changed then. */
  async write<R extends keyof Changes>(route: R, body: object, q: Question = {}): Promise<Changes[R]> {
    const res = await this.desk.request(this.place, route, { ...q, body }, this.signal);
    // As in `ask`: the routes check their answers against these types.
    return (await res.json()) as Changes[R];
  }

  /** The answer of `GET /api/context` as the text that it is made as. */
  async context(q: Question): Promise<string> {
    return (await this.desk.request(this.place, "GET /api/context", q, this.signal)).text();
  }
}

/**
 * `dp mcp accept` and `dp mcp revoke` (Wave 36, PRO-12): a person looks at what an agent may see and do in a project, says yes, and can take
 * it back. The record is core/mcpAccept.ts, and what an OK rests on is worked out by the desk that the tools ask too, so what is shown here is
 * what counts there. Neither command loads the MCP library.
 *
 * What is accepted is what was shown: it is worked out before the question. If something changes while the person reads, the OK does not fit
 * what the agent gets then, and the tools say so.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keyDir } from "../core/credentials.js";
import { ModelError } from "../core/modelEdits.js";
import { acceptMcp, revokeMcp, type AgentIdentity } from "../core/mcpAccept.js";
import { ONE_LINE_BAD, terminalLine } from "../core/util.js";
import { HUB_FILE, HubError, servedProjects } from "../server/hub.js";
import { effectivePermissions, type ProjectPermission, type RoleDef } from "../shared/permissions.js";
import { CannotOpen, CannotServe, openDesk, serveArgs, type DeskOptions, type Place, type Standing } from "./desk.js";
import * as texts from "./texts.js";

/** Where the commands say things, and how they ask. `ask` is null without a terminal: then nobody can say yes. */
export interface Terminal {
  say: (line: string) => void;
  /** What went wrong. */
  warn: (line: string, err?: unknown) => void;
  ask: ((question: string) => Promise<boolean>) | null;
}

/** Whom the options name. A CannotServe for both, or for one with no name. */
export function agentOf({ as, user }: { as?: string | undefined; user?: string | undefined }): AgentIdentity {
  if (as !== undefined && user !== undefined) throw new CannotServe(texts.AS_OR_USER);
  if (as !== undefined && !as.trim()) throw new CannotServe(texts.emptyName("--as"));
  if (user !== undefined && !user.trim()) throw new CannotServe(texts.emptyName("--user"));
  return as !== undefined ? { as: as.trim() } : user !== undefined ? { user: user.trim() } : { reader: true };
}

/** A project as a person knows it. */
const nameOf = ({ id, name }: Place): string => terminalLine(id === null || id === name ? name : `${name} (${id})`);

// ------------------------------------------------------------------ what is shown

/** Whom the agent acts as in a project, in words. */
function actsAs(agent: AgentIdentity, role: RoleDef): string {
  if ("reader" in agent) return "The agent acts as nobody: it was given no role, so it only reads.";
  if ("as" in agent) return `The agent acts as the role ${role.name}.`;
  return `The agent acts as ${agent.user}, who has the role ${role.name} here.`;
}

/** What it may change with that role: only of what an agent can use at all. */
function mayChange(agent: AgentIdentity, role: RoleDef): string {
  const held = effectivePermissions(role);
  const has = (p: ProjectPermission): boolean => held.includes(p);
  // With sign-in off a draft belongs to nobody, so the right to change one's own is the right to change any.
  const anyDraft = has("draft.edit.any") || ("as" in agent && has("draft.edit"));
  const can = [...(has("draft.create") ? ["start a draft"] : []), ...(anyDraft ? ["change any draft"] : has("draft.edit") ? ["change the drafts that this person started"] : [])];
  return can.length ? `It may ${can.join(" and ")}. A draft is a proposal: a person looks at it and applies it.` : "It may change nothing.";
}

/** What the person is shown of one project before the question. */
export function shownBefore(place: Place, agent: AgentIdentity, at: Exclude<Standing, { no: string }>): string[] {
  const { role, wanted } = at;
  return [
    `Project: ${nameOf(place)}`,
    `  ${place.root}`,
    actsAs(agent, role),
    `- It may read ${role.cannotSee.length ? `the project, but not what has one of these tags: ${role.cannotSee.join(", ")}` : "everything in the project"}.`,
    `- ${mayChange(agent, role)}`,
    `- ${texts.NEVER}`,
    `- ${wanted.code === null ? "It gets nothing of the code: dP has no code folder for this project." : `It may search the code in ${wanted.code}`}`,
  ].map(terminalLine);
}

// ------------------------------------------------------------------ connecting an AI app

/** The file of the `dp` command, for an app that does not find `dp` by itself. When dp runs from its source: the one that a build makes. */
function commandFile(): string {
  const beside = fileURLToPath(new URL("../cli.js", import.meta.url));
  return fs.existsSync(beside) ? beside : fileURLToPath(new URL("../../dist/cli.js", import.meta.url));
}

/** A character that a terminal acts on, or that changes how a line reads, as its code in JSON: so the line is safe to print and still exact. */
const asCode = (c: string): string => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;

/**
 * What an AI app needs to start dp for these options. The program and the file are whole paths: an app that is not started in a terminal has another
 * PATH. Nor has it the XDG_CONFIG_HOME of the terminal, and would look for the OK in another folder than the one it was written to.
 */
export function connection(o: DeskOptions): string {
  const dir = keyDir();
  const env = dir === keyDir({}) ? {} : { env: { XDG_CONFIG_HOME: path.dirname(dir) } };
  return JSON.stringify({ mcpServers: { designperspectives: { command: process.execPath, args: [commandFile(), "mcp", ...serveArgs(o)], ...env } } }, null, 2)
    .split("\n")
    .map((line) => line.replace(new RegExp(ONE_LINE_BAD, "g"), asCode))
    .join("\n");
}

// ------------------------------------------------------------------ the commands

/** What `asked` names of `all`, or what is wrong with it. */
function chosen<T extends { id: string | null }>(all: readonly T[], asked: readonly string[]): T[] {
  if (!asked.length) return [...all];
  const missing = asked.find((id) => !all.some((p) => p.id === id));
  if (missing !== undefined) throw new CannotServe(`There is no project ${JSON.stringify(missing)} in this hub. Its projects: ${all.map((p) => p.id).join(", ")}.`);
  return all.filter((p) => p.id !== null && asked.includes(p.id));
}

/** A failure that a person can do something about, as its sentence; anything else is thrown on. */
function said(e: unknown): string {
  if (e instanceof CannotOpen && e.cause instanceof Error) return e.cause.message;
  if (e instanceof CannotServe || e instanceof CannotOpen || e instanceof ModelError || e instanceof HubError) return e.message;
  throw e;
}

/** Shows what the agent gets, project by project, and asks for each. True when the agent has the OK of a person for one of them at the end. */
export async function acceptAgent(o: DeskOptions, projects: readonly string[], t: Terminal): Promise<boolean> {
  const { ask } = t;
  try {
    if (!ask) throw new CannotServe(texts.NO_TERMINAL);
    if (projects.length && !o.hub) throw new CannotServe(texts.PROJECT_NEEDS_HUB);
    const desk = openDesk(o, t.warn, ["accept"]);
    let isAccepted = false;
    for (const place of chosen(desk.places(), projects)) {
      const at = desk.standing(place);
      if ("no" in at) {
        t.say(terminalLine(`${nameOf(place)}: ${at.no}`));
        t.say("");
        continue;
      }
      for (const line of shownBefore(place, o.agent, at)) t.say(line);
      t.say("");
      if (at.ok === "ok") {
        t.say("A person has allowed this already, and nothing about it has changed.");
        isAccepted = true;
      } else {
        if (at.ok === "changed") t.say("A person allowed this agent before, and what it rests on is another now.");
        t.say(texts.GOES_TO_LLM);
        t.say(texts.NO_PROTECTION);
        if (await ask(`Let this agent use ${nameOf(place)}?`)) {
          acceptMcp(place.root, at.wanted);
          isAccepted = true;
          t.say(
            `Accepted, on this computer. \`${terminalLine(texts.commandLine(["dp", "mcp", "revoke", ...(place.id === null ? [place.root] : ["--hub", path.resolve(o.dir), "--project", place.id])]))}\` takes it back.`,
          );
        } else t.say(texts.NOTHING_ACCEPTED);
      }
      t.say("");
    }
    if (!isAccepted) return false;
    t.say(texts.TO_CONNECT);
    t.say("");
    t.say(connection(o));
    t.say("");
    t.say(texts.PLACES_MOVE);
    if (!desk.isLlmOn()) t.say(texts.OFF_FOR_NOW);
    return true;
  } catch (e) {
    t.warn(terminalLine(said(e)));
    return false;
  }
}

/** Takes every OK of a project back, or of the projects of a hub. It reads no model, so a broken one does not keep an OK. False when dp could not do it. */
export function revokeAgent(o: { dir: string; hub: boolean }, projects: readonly string[], t: Pick<Terminal, "say" | "warn">): boolean {
  const dir = path.resolve(o.dir);
  try {
    if (projects.length && !o.hub) throw new CannotServe(texts.PROJECT_NEEDS_HUB);
    if (o.hub && !fs.existsSync(path.join(dir, HUB_FILE))) throw new CannotServe(texts.noHub(dir));
    const places = o.hub ? chosen(servedProjects(dir), projects) : [{ id: null, root: dir }];
    for (const { id, root } of places) {
      const n = revokeMcp(root);
      // What is said of this folder would be taken for an answer about the projects of the hub, whose OKs still count.
      const hub = !o.hub && fs.existsSync(path.join(dir, HUB_FILE)) ? texts.isHub(texts.commandLine(["dp", "mcp", "revoke", "--hub", dir])) : null;
      if (hub && !n) throw new CannotServe(hub);
      const what = terminalLine(id ?? root);
      t.say(n ? `${what}: took back ${n === 1 ? "one OK" : `${n} OKs`}. No agent gets anything here until a person accepts one again.` : `${what}: there was no OK to take back.`);
      if (hub) t.say(terminalLine(hub));
    }
    return true;
  } catch (e) {
    t.warn(terminalLine(said(e)));
    if (e instanceof HubError) t.warn("Each project can be named by its own folder too: `dp mcp revoke FOLDER`.");
    return false;
  }
}

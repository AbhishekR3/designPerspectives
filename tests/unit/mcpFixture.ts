/** Fixtures of the tests of `dp mcp`: its desk for a folder, the OK of a person, the switch "Use an LLM", a hub of two shops, and an MCP connection in this process. */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { expect, vi } from "vitest";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { defaultSettings, writeSettings } from "../../src/assistant/settings.js";
import { acceptMcp, type AgentIdentity } from "../../src/core/mcpAccept.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { openDesk, type Desk, type DeskOptions } from "../../src/mcp/desk.js";
import { mcpServer } from "../../src/mcp/serve.js";
import type { RoleDef } from "../../src/shared/permissions.js";
import { tmpDir } from "./helpers.js";
import { shop } from "./visibleFixture.js";

export const READER: AgentIdentity = { reader: true };
export const ARCHITECT: AgentIdentity = { as: "architect" };

/** A role that sees all of the shop (visibleFixture.ts) but the vault. */
export const GUEST: RoleDef = { id: "guest", name: "Guest", permissions: ["open", "draft.create", "draft.edit"], defaultLens: "architect", cannotSee: ["Access: Secret"] };

export const optionsOf = (dir: string, agent: AgentIdentity = ARCHITECT, more: Partial<DeskOptions> = {}): DeskOptions => ({ dir, hub: false, agent, usersFile: null, codeRoot: null, ...more });

/** What a desk or a server wrote for the person: a line, and what it was about. */
export type Log = { line: string; err: unknown }[];
export const deskOf = (dir: string, agent?: AgentIdentity, more?: Partial<DeskOptions>, log: Log = []): Desk => openDesk(optionsOf(dir, agent, more), (line, err) => void log.push({ line, err }));

/** The OK of a person for what the agent gets now in each project of the desk that it can open, or in those with these IDs. */
export function allow(desk: Desk, ...ids: string[]): Desk {
  for (const place of desk.places()) {
    if (ids.length && !ids.includes(place.id ?? "")) continue;
    const at = desk.standing(place);
    if ("role" in at) acceptMcp(place.root, at.wanted);
  }
  return desk;
}

/** Turn "Use an LLM" on or off in the settings of a project, or of a hub. */
export const setLlm = (dir: string, enabled: boolean): void => void writeSettings(dir, { ...defaultSettings(), enabled });

/** The shop with a hidden vault, and a role that cannot see it. */
export function vaultShop(): string {
  const { root } = shop();
  saveRoles(root, [...presetRoles(), GUEST], null);
  return root;
}

/** A hub with the shops `till` and `bank`, which have the same model. */
export function twoShops(): string {
  const dir = tmpDir();
  for (const id of ["till", "bank"]) fs.cpSync(shop().root, path.join(dir, id), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "hub.json"),
    JSON.stringify({
      version: 1,
      name: "Shops",
      projects: [
        { id: "till", path: "till", name: "The till" },
        { id: "bank", path: "bank", name: "The bank" },
      ],
    }),
  );
  return dir;
}

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

/** An AI app that is connected to the server of `desk`, with the protocol as it goes over the wire (2025-06-18). */
export function connect(desk: Desk): { call: (name: string, args?: object) => Promise<ToolAnswer>; request: (method: string, params?: object) => Promise<any>; close: () => Promise<void> } {
  const [toServer, fromServer] = [new PassThrough(), new PassThrough()];
  const handle = serveStdio(() => mcpServer(desk), { transport: new StdioServerTransport(toServer, fromServer) });
  const waiting = new Map<number, (message: any) => void>();
  let rest = "";
  fromServer.on("data", (d: Buffer) => {
    const lines = (rest + d.toString("utf-8")).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const message = JSON.parse(line);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
  });
  let last = 0;
  const send = (message: object): void => void toServer.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const raw = (method: string, params: object): Promise<any> =>
    new Promise((resolve) => {
      const id = ++last;
      waiting.set(id, resolve);
      send({ id, method, params });
    });
  const hello = raw("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }).then((r) => {
    send({ method: "notifications/initialized" });
    return r.result;
  });
  const request = async (method: string, params: object = {}): Promise<any> => {
    const greeting = await hello;
    if (method === "initialize") return greeting;
    const { result, error } = await raw(method, params);
    if (error) throw new Error(error.message);
    return result;
  };
  return {
    request,
    call: async (name, args = {}) => {
      const { content, isError } = await request("tools/call", { name, arguments: args });
      return { text: content.map((c: { text: string }) => c.text).join("\n"), isError: isError === true };
    },
    close: () => handle.close(),
  };
}

/** A call of each tool that answers in any model. */
export const EACH_TOOL: readonly [string, object][] = [
  ["search", { query: "the" }],
  ["get_context", {}],
  ["get_plan", {}],
  ["check", {}],
];

// ------------------------------------------------------------------ dp as a process of its own

const children = new Set<ChildProcess>();
/** To run after each test that starts one. */
export function endChildren(): void {
  for (const c of children) c.kill("SIGKILL");
  children.clear();
}

/** `dp mcp` as an AI app starts it, with what came out on each side. */
export function start(args: string[], preload: string[] = []) {
  const child = spawn(process.execPath, [...["tsx", ...preload].flatMap((m) => ["--import", m]), "src/cli.ts", "mcp", ...args], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
  children.add(child);
  const said = { out: "", err: "" };
  child.stdout.on("data", (d) => (said.out += d));
  child.stderr.on("data", (d) => (said.err += d));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  /** Every line of standard output, which has to be a message of the protocol. */
  const messages = (): any[] =>
    said.out
      .split("\n")
      .slice(0, -1)
      .map((line) => JSON.parse(line));
  const send = (message: object): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const answer = async (id: number): Promise<any> => {
    await vi.waitFor(() => expect(messages().some((m) => m.id === id)).toBe(true), { timeout: 15_000, interval: 20 });
    return messages().find((m) => m.id === id);
  };
  return { child, said, ended, messages, send, answer };
}

export const CLIENT = { name: "test", version: "1" };
/** The parameters that each request of the protocol of 2026-07-28 carries. */
export const modern = (params: object): object => ({
  ...params,
  _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": CLIENT, "io.modelcontextprotocol/clientCapabilities": {} },
});

// ------------------------------------------------------------------ reading an answer

/** The parts of a text outside its blocks and in them, by the rule of Markdown: a block ends at a fence as long as the one it started with. */
export function split(text: string): { outside: string; inside: string } {
  const [outside, inside]: [string[], string[]] = [[], []];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const at = /^(`{3,})/.exec(line)?.[1];
    if (fence === null && at) fence = at;
    else if (fence !== null && line.startsWith(fence)) fence = null;
    else (fence === null ? outside : inside).push(line);
  }
  expect(fence).toBeNull();
  return { outside: outside.join("\n"), inside: inside.join("\n") };
}

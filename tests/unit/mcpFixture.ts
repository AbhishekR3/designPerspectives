/** Fixtures of the tests of `dp mcp`: its desk for a folder, the OK of a person, the switch "Use an LLM", a hub of two shops, and an MCP connection in this process. */

import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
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

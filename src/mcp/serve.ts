/**
 * The MCP server of `dp mcp` (Wave 36, PRO-12): the tools as the protocol has them, over standard input and output. This is the only file that
 * loads the MCP library, and src/cli.ts loads this one only to serve, so no other command pays for it. What a tool does is in tools.ts, and
 * whether the agent may in desk.ts.
 *
 * A tool never fails in the protocol: a refusal is its answer (`isError`), with dp's own sentence, and so is a mistake in dp, with a sentence
 * that says so. What went wrong then is on standard error, with its stack.
 */

import type { Writable } from "node:stream";
import { McpServer, type CallToolResult, type ToolAnnotations } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { version } from "../core/project.js";
import { FIND_KINDS } from "../shared/types.js";
import { CannotOpen, Refused, type Desk } from "./desk.js";
import { check, getContext, getPlan, search } from "./tools.js";
import { INPUTS, INSTRUCTIONS, TOOLS, UNEXPECTED } from "./texts.js";

/** What a tool that only reads says of itself to the AI app, which can ask the person less often then. */
const READS: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** The answer of a tool, whatever happens in it. */
async function resultOf(desk: Desk, make: () => Promise<string>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: await make() }] };
  } catch (e) {
    if (!(e instanceof Refused)) desk.report(e);
    else if (e instanceof CannotOpen) desk.report(e.cause);
    return { isError: true, content: [{ type: "text", text: e instanceof Refused ? e.message : UNEXPECTED }] };
  }
}

/** A server with the tools of `dp mcp` for one connection. */
export function mcpServer(desk: Desk): McpServer {
  const server = new McpServer({ name: "designperspectives", title: "designPerspectives", version: version() }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  const text = z.string().max(4000);
  // As long as the routes take words and names.
  const short = z.string().max(500);
  const draft = text.optional().describe(INPUTS.draft);
  const ofHub = { project: text.optional().describe(INPUTS.project) };
  // Only a hub has more than one project. Without the field a tool reads `undefined` there, which its type allows.
  const project = desk.isHub ? ofHub : ({} as typeof ofHub);

  server.registerTool(
    "search",
    {
      ...TOOLS.search,
      inputSchema: z
        .object({
          query: short.min(1).describe(INPUTS.query),
          kinds: z.array(z.enum(FIND_KINDS)).optional().describe(INPUTS.kinds),
          limit: z.int().min(1).max(50).optional().describe(INPUTS.limit),
          draft,
          ...project,
        })
        .strict(),
      annotations: READS,
    },
    (asked, { mcpReq }) => resultOf(desk, () => search(desk, asked, mcpReq.signal)),
  );
  server.registerTool(
    "get_context",
    { ...TOOLS.get_context, inputSchema: z.object({ id: short.optional().describe(INPUTS.id), file: text.optional().describe(INPUTS.file), draft, ...project }).strict(), annotations: READS },
    (asked, { mcpReq }) => resultOf(desk, () => getContext(desk, asked, mcpReq.signal)),
  );
  server.registerTool("get_plan", { ...TOOLS.get_plan, inputSchema: z.object({ draft: text.optional().describe(INPUTS.planDraft), ...project }).strict(), annotations: READS }, (asked, { mcpReq }) =>
    resultOf(desk, () => getPlan(desk, asked, mcpReq.signal)),
  );
  server.registerTool("check", { ...TOOLS.check, inputSchema: z.object({ draft, ...project }).strict(), annotations: READS }, (asked, { mcpReq }) =>
    resultOf(desk, () => check(desk, asked, mcpReq.signal)),
  );
  return server;
}

/** How long a call that still runs is waited for at the end, in ms. */
const LAST_WAIT = 2000;

/** Serve until standard input ends or the process is told to stop. `out`: where the protocol goes (`takeStdout`). */
export function serveMcp(desk: Desk, out: Writable): void {
  const { stdin } = process;
  const handle = serveStdio(() => mcpServer(desk), { transport: new StdioServerTransport(stdin, out), onerror: (e) => desk.report(e) });
  let ended = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    // The process ends by itself when nothing runs any more. A call that hangs does not keep it: nobody reads its answer.
    setTimeout(() => process.exit(0), LAST_WAIT).unref();
    void handle.close().finally(() => stdin.destroy());
  };
  stdin.on("end", end);
  stdin.on("close", end);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, end);
}

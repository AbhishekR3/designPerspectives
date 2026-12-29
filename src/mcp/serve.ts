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
import { Project, version } from "../core/project.js";
import { FIND_KINDS } from "../shared/types.js";
import { CannotOpen, Refused, type Desk } from "./desk.js";
import { OPERATIONS } from "./operations.js";
import { check, getContext, getPlan, proposeDraft, search } from "./tools.js";
import { INPUTS, INSTRUCTIONS, mustBeText, noInput, NOT_FOR_YOU, TOOLS, UNEXPECTED } from "./texts.js";

/** What a tool that only reads says of itself to the AI app, which can ask the person less often then. */
const READS: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** The same of the one that proposes. "Destructive" is the protocol's word for a tool that does more than add: this one changes and removes parts of a draft, which can be a person's own. (dp keeps a copy of it from before, core/draftCopies.ts.) */
const PROPOSES: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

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

  const said = (most: number, what: string) =>
    z
      .string({ error: mustBeText(most) })
      .max(most, { error: mustBeText(most) })
      .optional()
      .describe(what);
  const proposal = {
    title: said(200, INPUTS.title),
    description: said(4000, INPUTS.description),
    draft: said(4000, INPUTS.into),
    version: said(64, INPUTS.version),
    // Told in full and let through as it is: what is wrong in a list is for dp's own reader to say (operations.ts).
    operations: z
      .unknown()
      .optional()
      .meta({ ...OPERATIONS }),
    ...project,
  };
  const inputSchema = z.strictObject(proposal, { error: (issue) => (issue.code === "unrecognized_keys" ? noInput(issue.keys, Object.keys(proposal)) : undefined) }).meta({ required: ["operations"] });
  // Always listed, because what a role may do can change while the server runs. An agent without a role never gets one.
  const description = `${desk.onlyReads ? `${NOT_FOR_YOU} ` : ""}${TOOLS.propose_draft.description}`;
  server.registerTool("propose_draft", { ...TOOLS.propose_draft, description, inputSchema, annotations: PROPOSES }, (asked, { mcpReq }) =>
    resultOf(desk, () => proposeDraft(desk, asked, mcpReq.signal)),
  );
  return server;
}

/** How long a call that still runs is waited for at the end, in ms. It never cuts a change in two: dp writes one without letting a timer run (desk.ts). */
const LAST_WAIT = 2000;

/** Serve until standard input ends or the process is told to stop. `out`: where the protocol goes (`takeStdout`). */
export function serveMcp(desk: Desk, out: Writable): void {
  Project.HISTORY = 0; // nobody can undo in this process, and each step would keep a whole model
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

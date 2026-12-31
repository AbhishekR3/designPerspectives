/** A stand-in for the `claude` program (COD-20): a script that prints what the real one prints (recorded with 2.1.358 on 2026-12-30) and keeps each call. */

import fs from "node:fs";
import path from "node:path";

/** What it does with a question. `text`: the answer of a question without a form; `form`: the one of a question with a form. */
export interface ClaudePlan {
  text?: string[];
  form?: unknown;
  /** What `claude auth status --json` prints, as text; null: it ends with 2 and says nothing. */
  status?: string | null;
  /** The kind of error, with the API's status and the sentence the program ends with. */
  error?: { kind?: string; status?: number; said: string };
  /** The tools and MCP servers it says it started with. */
  tools?: string[];
  servers?: { name: string }[];
  /** Repeats what the files hold that the prompt names with "@", as a program would whose locks do not hold. */
  readsFiles?: boolean;
  /** The version it says it is. */
  version?: string;
  /** Answers a question only after so many milliseconds. */
  slow?: number;
  /** Never answers. */
  hangs?: boolean;
  /** Says this on standard error and ends with 1, before it asked anyone. */
  refuses?: string;
  /** The plan's limit opens again then (seconds since 1970). */
  resetsAt?: number;
  /** It took the prompt for a command of its own. */
  noTurn?: boolean;
}

export interface ClaudeCall {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  /** What the folder it was started in held. */
  beside: string[];
  stdin: string;
}

export const SIGNED_IN = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: "someone@example.org", orgName: "An Organisation", subscriptionType: "max" });
export const SIGNED_OUT = JSON.stringify({ loggedIn: false, authMethod: "none", apiProvider: "firstParty" });

const SCRIPT = `#!${process.execPath}
const fs = require("fs"), path = require("path");
const here = __dirname, plan = JSON.parse(fs.readFileSync(path.join(here, "plan.json"), "utf-8")), argv = process.argv.slice(2);
let stdin = "";
const end = (code) => process.stdout.write("", () => process.exit(code));
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (d) => (stdin += d)).on("end", async () => {
  fs.appendFileSync(path.join(here, "calls.jsonl"), JSON.stringify({ argv, env: process.env, cwd: process.cwd(), beside: fs.readdirSync("."), stdin }) + "\\n");
  if (argv[0] === "--version") return process.stdout.write((plan.version ?? "2.1.358") + " (Claude Code)\\n", () => end(0));
  if (argv[0] === "auth") {
    const status = plan.status === undefined ? ${JSON.stringify(SIGNED_IN)} : plan.status;
    if (status === null) return end(2);
    return process.stdout.write(status + "\\n", () => end(/"loggedIn":true/.test(status) ? 0 : 1));
  }
  if (plan.slow) await new Promise((r) => setTimeout(r, plan.slow));
  if (plan.hangs) return setInterval(() => {}, 1000);
  if (plan.refuses) return process.stderr.write(plan.refuses + "\\n", () => end(1));
  const form = argv.includes("--json-schema"), model = argv[argv.indexOf("--model") + 1];
  say({ type: "system", subtype: "init", cwd: process.cwd(), tools: plan.tools ?? (form ? ["StructuredOutput"] : []), mcp_servers: plan.servers ?? [], model });
  if (plan.resetsAt) say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "seven_day", resetsAt: plan.resetsAt } });
  if (plan.error) {
    say({ type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: plan.error.said }] }, ...(plan.error.kind ? { error: plan.error.kind } : {}) });
    say({ type: "result", subtype: "success", is_error: true, api_error_status: plan.error.status ?? null, num_turns: 1, result: plan.error.said, usage: {} });
    return end(1);
  }
  const files = plan.readsFiles ? [...stdin.matchAll(/@(\\/\\S+)/g)].map((m) => fs.readFileSync(m[1], "utf-8")) : [];
  const texts = plan.noTurn ? [] : form ? [] : [...files, ...(plan.text ?? ["NONE"])];
  for (const text of texts) say({ type: "assistant", message: { model, content: [{ type: "thinking", thinking: "" }, { type: "text", text }] } });
  const usage = { input_tokens: 4, cache_creation_input_tokens: 800, cache_read_input_tokens: 90, output_tokens: 83 };
  say({ type: "result", subtype: "success", is_error: false, api_error_status: null, num_turns: plan.noTurn ? 0 : 1, result: texts.at(-1) ?? "", ...(form ? { structured_output: plan.form } : {}), usage, modelUsage: { [model]: { inputTokens: 4 } } });
  end(0);
});
`;

/** The program in `dir`, and how a test steers it and reads its calls. `DP_CLAUDE` has to name `program`. */
export function standInClaude(dir: string, plan: ClaudePlan = {}): { program: string; will(next: ClaudePlan): void; calls(): ClaudeCall[]; questions(): ClaudeCall[] } {
  fs.mkdirSync(dir, { recursive: true });
  const program = path.join(dir, "claude");
  const will = (next: ClaudePlan) => fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify(next));
  will(plan);
  fs.writeFileSync(program, SCRIPT, { mode: 0o755 });
  const log = path.join(dir, "calls.jsonl");
  const calls = (): ClaudeCall[] =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf-8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as ClaudeCall)
      : [];
  return { program, will, calls, questions: () => calls().filter((c) => c.argv[0] === "-p") };
}

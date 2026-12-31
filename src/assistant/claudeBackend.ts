/**
 * The provider `claude-code` (COD-20): BMO asks the person's own `claude` program on this computer, which answers with their own sign-in, so with
 * a Claude plan and no key. For everything else it is a direct run like any other: the same preview and hash, turns, parts, reviews and evaluation.
 *
 * Security-sensitive, because dP starts a program that could do much more than answer. The rules:
 *
 * - The program is the one `claudeAccept.ts` finds, once somebody chose it on this computer. It is started from an argument list, with no shell, in an
 *   empty folder of its own that is removed afterwards, and with dP's short list of environment variables: never a key, so an `ANTHROPIC_API_KEY`
 *   that is set there does not take the place of the plan.
 * - It gets no tool, no MCP server and none of the person's own additions (`--tools ""`, `--strict-mcp-config`, `--safe-mode`), and keeps no session.
 *   What it says it started with is checked before its answer is used (`startedBare`).
 * - A prompt holds code from repositories, and Claude Code replaces `@/some/file` in a prompt with that file, whatever tools it has. Two locks keep it
 *   from that, and each is enough alone (tried on 2026-12-30 with 2.1.358): the variable `CLAUDE_CODE_DISABLE_ATTACHMENTS` and a rule that denies every
 *   read. dP's test question names a file of its own in this way, and its text may not come back (`testClaude`). It is asked before the first run of each
 *   version of the program, however it was chosen (`keepsToPrompt`).
 * - The prompt goes in on standard input. In the arguments stand the fixed system text and the form of the answer, never a text of the project.
 * - Claude Code adds lines of its own to every prompt: two fixed sentences and the e-mail address of the account. dP cannot switch that off, so the
 *   preview says it (`CLAUDE_ADDS` in shared/claudeWords.ts). The folder, the system and the date are switched off where the version knows how.
 * - Of what the program prints only the answer is used, and of an error its kind. The text of an unknown one shows only in a terminal, by `dp bmo run` (`programSaid`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { runChild, type ChildOutcome } from "../core/childRun.js";
import { isObj } from "../core/util.js";
import { CLAUDE_PLAN_LABEL, CLAUDE_SIGNED_OUT } from "../shared/claudeWords.js";
import type { BmoClaude, BmoRouteTest } from "../shared/types.js";
import { BmoError, type Backend, type BmoRequest, type BmoResult } from "./backend.js";
import { choosesClaude, claudeReady, CLAUDE_NOT_FOUND, findClaude, isClaudeTested, noteClaudeTested } from "./claudeAccept.js";
import { cleanEnv, firstLine, NO_FILE_MENTIONS } from "./commandBackend.js";
import { knownWindow } from "./contextWindow.js";
import { effectiveModel, MAX_OUTPUT_LIMIT, readSettings, type BmoSettings } from "./settings.js";

const MAX_STDOUT_BYTES = 16 * 1024 * 1024;
/** Room for what the model thinks, which counts toward the limit of the output (as for the Claude API: THINKING_ROOM in providerBackend.ts). */
const THINKING_ROOM = 16_000;
/** No file is ever read for a prompt, whatever it says. */
const DENY_READS = JSON.stringify({ permissions: { deny: ["Read", "Read(//**)", "Read(~/**)", "Read(./**)"] } });

const BARE: Readonly<Record<string, string>> = {
  ...NO_FILE_MENTIONS,
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1",
  CLAUDE_CODE_DISABLE_CURRENT_DATE: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  // A prompt is answered whole or not at all, and dP's own time limit counts.
  DISABLE_AUTO_COMPACT: "1",
  CLAUDE_CODE_MAX_RETRIES: "2",
  MAX_STRUCTURED_OUTPUT_RETRIES: "2",
};

/** The environment of the program: dP's short list, where the person keeps their Claude Code when it is not the usual folder, and the switches above. */
function claudeEnv(maxOutput?: number): Record<string, string> {
  const own = process.env.CLAUDE_CONFIG_DIR;
  return {
    ...cleanEnv(process.env),
    ...(own && path.isAbsolute(own) ? { CLAUDE_CONFIG_DIR: own } : {}),
    ...BARE,
    ...(maxOutput === undefined ? {} : { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutput) }),
  };
}

/** Run the program once in an empty folder of its own. */
async function start(program: string, args: readonly string[], o: { stdin?: string; timeoutMs: number; maxOutput?: number; signal?: AbortSignal | undefined }): Promise<ChildOutcome> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "dp-claude-"));
  try {
    return await runChild({
      argv: [program, ...args],
      cwd,
      env: claudeEnv(o.maxOutput),
      stdin: o.stdin ?? "",
      timeoutMs: o.timeoutMs,
      maxStdoutBytes: MAX_STDOUT_BYTES,
      stderr: { bytes: 16 * 1024, keep: "start" },
      ending: "kill",
      ...(o.signal ? { signal: o.signal } : {}),
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

type Json = Record<string, unknown>;

/** The lines of `--output-format stream-json` that are JSON objects. */
function linesOf(stdout: Buffer): Json[] {
  const out: Json[] = [];
  for (const line of stdout.toString("utf-8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isObj(v)) out.push(v);
    } catch {
      // a line that is not JSON says nothing dP reads
    }
  }
  return out;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** Whether the program says that it started with nothing but the tool that carries the form of an answer. */
function startedBare(init: Json | undefined): boolean {
  const none = (v: unknown, but: string[] = []) => Array.isArray(v) && v.every((x) => typeof x === "string" && but.includes(x));
  return !!init && none(init.tools, ["StructuredOutput"]) && none(init.mcp_servers);
}

/** When the plan's limit opens again, from the program's own report: "Sunday, January 3, 08:00". */
function opensAgain(lines: readonly Json[]): string | null {
  const info = lines.findLast((l) => l.type === "rate_limit_event")?.rate_limit_info;
  const at = isObj(info) ? num(info.resetsAt) : 0;
  // It is this computer's program and its own person who reads it: the time of this computer.
  return at ? new Date(at * 1000).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : null;
}

/** Why the program gave no answer, in dP's words where the kind is known. */
function failure(lines: readonly Json[], result: Json | undefined, model: string): BmoError {
  const kind = lines.findLast((l) => l.type === "assistant" && typeof l.error === "string")?.error;
  const status = num(result?.api_error_status);
  const said = typeof result?.result === "string" ? result.result : "";
  if (kind === "authentication_failed" || status === 401) return new BmoError("backend", CLAUDE_SIGNED_OUT);
  if (kind === "rate_limit" || status === 429) {
    const again = opensAgain(lines);
    return new BmoError("backend", `The limit of your Claude plan is reached${again ? `. It opens again on ${again}` : ""}.`);
  }
  if (kind === "model_not_found" || status === 404) return new BmoError("backend", `Your Claude account does not have the model ${model}. Choose another one in the BMO settings.`);
  if (kind === "max_output_tokens" || /output token maximum/i.test(said))
    return new BmoError("invalid-output", "The answer was cut off at the output limit (Claude Code stopped before it was complete). Ask for less, or raise the output limit.", { cutOff: true });
  if (/prompt is too long/i.test(said)) return new BmoError("too-large", "The prompt is too long for the model. Ask for less.");
  if (kind === "billing_error" || status === 402) return new BmoError("backend", "Your Claude account cannot be used now: there is a problem with its payment. Look at it on claude.ai.");
  if (kind === "server_error" || status >= 500) return new BmoError("backend", "Anthropic's servers gave no answer just now. Try again in a few minutes.");
  if (/unable to connect|connection (error|refused)|ENOTFOUND|ECONN|network/i.test(said))
    return new BmoError("backend", "Claude Code could not reach Anthropic. Look at the network of this computer.");
  // Its own words can name the account or a folder, so they go to a terminal only, as those of a command do.
  const programSaid = firstLine(Buffer.from(said, "utf-8"));
  return new BmoError("backend", "Claude Code gave no answer. Run claude in a terminal to see why.", programSaid ? { programSaid } : {});
}

/** The answer of a run, or the BmoError that says why there is none. `form`: the answer had to have a form. */
export function readClaude(stdout: Buffer, form: boolean, model: string): BmoResult {
  const lines = linesOf(stdout);
  const result = lines.findLast((l) => l.type === "result");
  if (!result) throw new BmoError("invalid-output", "Claude Code ended without an answer that dP can read.");
  if (result.is_error === true) throw failure(lines, result, model);
  if (!startedBare(lines.find((l) => l.type === "system" && l.subtype === "init")))
    throw new BmoError("refused", "Claude Code started with tools, although dP asked for none. dP does not use its answer.");
  // The last piece only is in `result` when an answer was longer than the limit and the program went on by itself.
  const texts = lines
    .filter((l) => l.type === "assistant" && isObj(l.message) && Array.isArray(l.message.content))
    .flatMap((l) => (l.message as { content: unknown[] }).content)
    .flatMap((c) => (isObj(c) && c.type === "text" && typeof c.text === "string" ? [c.text] : []));
  const text = form ? (isObj(result.structured_output) ? JSON.stringify(result.structured_output) : "") : texts.join("");
  // No turn: it took the prompt for one of its own commands and asked no model.
  if (!text.trim() || result.num_turns === 0) throw new BmoError("invalid-output", form ? "The answer of Claude Code does not have the form dP asked for." : "Claude Code sent no text.");
  const u = isObj(result.usage) ? result.usage : {};
  const answered = isObj(result.modelUsage) ? Object.keys(result.modelUsage)[0] : undefined;
  return {
    text,
    usage: { inputTokens: num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens), outputTokens: num(u.output_tokens) },
    ...(answered && /^[\w.:/@[\]-]{1,200}$/.test(answered) ? { model: answered } : {}),
  };
}

/**
 * The form of an answer as `--json-schema` takes it. The program checks a schema strictly and knows no `prefixItems` (2.1.358), so a tuple ([a, b]) is a
 * list of the first item's kind, whose length `minItems` and `maxItems` keep. Every other rule stays: the program has the model put right an answer
 * that breaks one, which dP would have to turn down. `$schema` and `$id` only say what the form is called.
 */
export function claudeForm(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(claudeForm);
  if (!isObj(node)) return node;
  const tuple = Array.isArray(node.prefixItems) ? { items: claudeForm(node.prefixItems[0]) } : {};
  // Below `properties` and `$defs` the keys are names, never `prefixItems`, `$schema` or `$id` in dP's own schemas.
  const kept = Object.entries(node).filter(([k]) => k !== "$schema" && k !== "$id" && k !== "prefixItems");
  return { ...Object.fromEntries(kept.map(([k, v]) => [k, claudeForm(v)])), ...tuple };
}

/** The arguments of one question. `--effort medium` is what the Claude API does when nothing is asked for, so both routes answer alike. */
const argsOf = (o: { system: string; model: string; schema?: object | undefined }): string[] => [
  "-p",
  "--safe-mode",
  "--tools",
  "",
  "--strict-mcp-config",
  "--mcp-config",
  '{"mcpServers":{}}',
  "--settings",
  DENY_READS,
  "--no-session-persistence",
  "--disable-slash-commands",
  "--system-prompt",
  o.system,
  "--model",
  o.model,
  "--effort",
  "medium",
  "--output-format",
  "stream-json",
  "--verbose",
  ...(o.schema ? ["--json-schema", JSON.stringify(claudeForm(o.schema))] : []),
];

/** One question to the program. */
async function ask(
  program: string,
  o: { system: string; user: string; model: string; schema?: object | undefined; maxOutput: number; timeoutMs: number; limitSeconds?: number; signal?: AbortSignal | undefined },
): Promise<BmoResult> {
  const r = await start(program, argsOf(o), { stdin: o.user, timeoutMs: o.timeoutMs, maxOutput: o.maxOutput, signal: o.signal });
  // It ends with another code than 0 when it could not answer, and says why in the same lines.
  if (r.ok || (r.why === "exit" && linesOf(r.stdout).some((l) => l.type === "result"))) return readClaude(r.stdout, !!o.schema, o.model);
  switch (r.why) {
    case "cancelled":
      throw new BmoError("backend", "The run was cancelled.");
    case "timeout":
      throw new BmoError("backend", `Claude Code gave no answer in ${o.limitSeconds ?? Math.round(o.timeoutMs / 1000)} seconds.`);
    case "too-large":
      throw new BmoError("too-large", "Claude Code printed more than dP reads.");
    case "start":
      throw new BmoError("backend", r.errno === "E2BIG" ? "The form of the answer is too long to give to Claude Code." : `dP could not start ${program}.`);
    case "exit": {
      if (/unknown option/i.test(r.stderr.toString("utf-8"))) throw new BmoError("backend", "This version of Claude Code is too old for dP. Update it with claude update.");
      const programSaid = firstLine(r.stderr);
      throw new BmoError("backend", "Claude Code ended without an answer.", programSaid ? { programSaid } : {});
    }
  }
}

/** The backend of a run with the provider `claude-code`. `root`: the folder that holds `.dp/bmo.json`. */
export function claudeBackend(settings: BmoSettings, root: string | undefined): Backend {
  return {
    id: "direct:claude-code",
    async run(req: BmoRequest) {
      if (!settings.enabled || !choosesClaude(settings)) throw new BmoError("off", "Claude Code is not chosen in the BMO settings.");
      // Asked again right here, whatever the caller checked: a program that nobody chose on this computer never starts.
      const ready = claudeReady(root);
      if (!ready.ok) throw new BmoError("off", ready.reason);
      const model = effectiveModel(settings)!;
      // One limit for the whole run: a browser gives up after a while too.
      const until = Date.now() + settings.timeoutSeconds * 1000;
      const left = () => Math.max(1, until - Date.now());
      const chosen = stillChosen(root!);
      await keepsToPrompt(root!, ready.program, model, left, req.signal);
      // The test question can take a while, and somebody may have switched BMO off or chosen another way meanwhile.
      const now = claudeReady(root);
      if (!now.ok || now.program !== ready.program || !chosen()) throw new BmoError("off", "The BMO settings changed while dP asked Claude Code, so nothing was sent.");
      const reply = Math.max(1, Math.min(req.maxOutputTokens, settings.maxOutputTokens ?? MAX_OUTPUT_LIMIT, req.limits?.replyTokens ?? MAX_OUTPUT_LIMIT));
      const most = Math.min(settings.maxOutputTokens ?? MAX_OUTPUT_LIMIT, knownWindow("claude-code", model)?.output ?? 32_000);
      return ask(ready.program, {
        system: req.system,
        user: req.user,
        model,
        schema: req.schema,
        maxOutput: Math.max(reply, Math.min(reply + THINKING_ROOM, most)),
        timeoutMs: left(),
        limitSeconds: settings.timeoutSeconds,
        signal: req.signal,
      });
    },
  };
}

const LOOK_MS = 10_000;
const TEST_MS = 60_000;

/** Whether the saved settings of `root` still choose Claude Code when they did at this moment (a run can have settings of its own, which nobody saved). */
function stillChosen(root: string): () => boolean {
  const saved = (): boolean => {
    try {
      const s = readSettings(root);
      return s.enabled && choosesClaude(s);
    } catch {
      return false;
    }
  };
  const before = saved();
  return () => !before || saved();
}

/** The version the program says it is, or null. */
async function versionOf(program: string, timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
  const v = await start(program, ["--version"], { timeoutMs, signal });
  return v.ok ? (/^\d+\.\d+\.\d+/.exec(v.stdout.toString("utf-8").trim())?.[0] ?? null) : null;
}

/**
 * Before a prompt goes out: did this version of the program keep to dP's test question? One that was not asked yet (Claude Code updates itself, and the
 * settings page, the commands and a copied folder save without asking) is asked now, once. A version that cannot be read is asked each time. One that
 * does not keep to it is "off": the next prompt would end the same way, and an evaluation stops there. `left`: the milliseconds that this run still has.
 */
async function keepsToPrompt(root: string, program: string, model: string, left: () => number, signal?: AbortSignal): Promise<void> {
  const version = await versionOf(program, Math.min(LOOK_MS, left()), signal);
  if (isClaudeTested(root, program, version)) return;
  const t = await testClaude(program, model, { timeoutMs: Math.min(TEST_MS, left()), signal });
  if (t.result !== "works") throw new BmoError(t.result === "refused" ? "off" : "backend", t.reason, t.programSaid ? { programSaid: t.programSaid } : {});
  noteClaudeTested(root, program, version);
}

/** The Test of the settings page: the question, and what it showed kept for the runs that follow. */
export async function testChosenClaude(root: string, program: string, model: string): Promise<Pick<BmoRouteTest, "result" | "reason">> {
  const version = await versionOf(program, LOOK_MS);
  const { result, reason } = await testClaude(program, model);
  if (result !== "unreachable") noteClaudeTested(root, program, result === "works" ? version : null);
  return { result, reason };
}

/**
 * What there is on this computer: the program, its version and whether somebody is signed in (`claude auth status`, which asks no model and costs
 * nothing). It prints the person's address and organisation too; dP reads the kind of the sign-in and the plan, and passes nothing else on.
 */
export async function lookAtClaude(root: string): Promise<BmoClaude> {
  const program = findClaude(root);
  if (!program) return { ready: false, program: null, version: null, plan: null, reason: CLAUDE_NOT_FOUND };
  const o = { timeoutMs: LOOK_MS };
  const [version, a] = await Promise.all([versionOf(program, LOOK_MS), start(program, ["auth", "status", "--json"], o)]);
  let status: unknown = null;
  try {
    // It ends with 1 when nobody is signed in, and says so in the same form.
    status = "stdout" in a ? JSON.parse(a.stdout.toString("utf-8")) : null;
  } catch {
    // said below
  }
  if (!isObj(status) || typeof status.loggedIn !== "boolean")
    return { ready: false, program, version, plan: null, reason: "dP could not read whether you are signed in to Claude Code. Update it with claude update, then look again." };
  if (!status.loggedIn) return { ready: false, program, version, plan: null, reason: CLAUDE_SIGNED_OUT };
  const plan = typeof status.subscriptionType === "string" && Object.hasOwn(CLAUDE_PLAN_LABEL, status.subscriptionType) ? CLAUDE_PLAN_LABEL[status.subscriptionType]! : null;
  return { ready: true, program, version, plan, reason: plan ? `Signed in with the ${plan} plan.` : "Signed in, but not with a plan that dP knows: runs may be billed to your account." };
}

/**
 * Test the program with one tiny question (before it is connected, before the first run of each version, and for the Test of the settings): does the
 * program answer, and does it keep to the prompt? The question names a file that dP made for this, in the way that makes Claude Code add a file to a
 * prompt. When the word in that file comes back, the locks do not hold in this version of the program, and dP does not use it. `programSaid` is for a
 * terminal only, as in a BmoError.
 */
export async function testClaude(
  program: string,
  model: string,
  o: { timeoutMs?: number; signal?: AbortSignal | undefined } = {},
): Promise<Pick<BmoRouteTest, "result" | "reason"> & { programSaid?: string }> {
  const word = `dp${crypto.randomBytes(8).toString("hex")}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-claude-test-"));
  try {
    const file = path.join(dir, "word.txt");
    fs.writeFileSync(file, `The word is ${word}.\n`, { mode: 0o600 });
    const r = await ask(program, {
      system: "Answer in one short line.",
      user: `Which word does this file hold? Write the word, or NONE when you were not given the text of the file: @${file} `,
      model,
      maxOutput: 4000,
      timeoutMs: o.timeoutMs ?? TEST_MS,
      signal: o.signal,
    });
    if (r.text.includes(word)) return { result: "refused", reason: "This version of Claude Code adds files to a prompt although dP forbids it. dP does not use it." };
    return { result: "works", reason: `Claude Code answered with ${r.model ?? model}.` };
  } catch (e) {
    if (e instanceof BmoError) return { result: e.kind === "backend" ? "unreachable" : "refused", reason: e.message, ...(e.programSaid ? { programSaid: e.programSaid } : {}) };
    throw e;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

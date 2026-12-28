/**
 * Compare models on BMO's evaluation cases (Wave 20; not shipped: scripts/ is not in the package). It answers every prompt that
 * `dp bmo eval --preview` writes with a coding agent's command-line program, several times and with several models, and lets dp's own
 * scorer judge the replies (`runEval`, the same code as `dp bmo eval --yes-send` with the handoff backend).
 *
 *   npx tsx scripts/bmo-compare.ts run DIR --cli PROGRAM --models A,B,C [--repeats 3] [--effort medium] [--jobs 3] [--stop-at 70] [--with-schema] [--task T] [--case T/ID]
 *   npx tsx scripts/bmo-compare.ts score DIR [--key FILE] [--price FILE]
 *   npx tsx scripts/bmo-compare.ts talk DIR --cli PROGRAM --models A,B,C --project FOLDER --sheet FILE --person MODEL [--rounds 9] [--effort medium]
 *   npx tsx scripts/bmo-compare.ts judge DIR --cli PROGRAM --judges A,B --models A,B,C [--arm medium] [--jobs 3] [--task T]
 *   npx tsx scripts/bmo-compare.ts judge-talk DIR --cli PROGRAM --judges A,B --models A,B,C --sheet FILE [--repeats 3]
 *
 * DIR is a folder outside the repository. It gets `project/` (settings and prompts; the backend must be the handoff, so dp itself never
 * sends anything), `cwd/` (the empty folder the program runs in), `runs/` (one file per reply, written as it ends) and `scores/`.
 *
 * What the program may do: nothing but answer. It starts without a shell, with a short environment (no key of a provider), with no tools,
 * MCP servers, settings, skills or saved session, and the prompt on standard input. A run is thrown away when the program says that it had
 * a tool or a server. The cases' expected answers are in the repository, which the program never sees.
 *
 * The subscription's limits: the program reports how much of the 5-hour window is used. Above `--stop-at` percent (or when a run is refused
 * for the limit) nothing new starts until the window resets. A reply that is on disk for the same prompt is never asked for again, so a
 * run that was stopped goes on where it was. One repeat of all models is finished before the next starts, so a stop leaves whole repeats.
 *
 * `talk`: one whole "Talk it through" for each model, on a copy of `--project` (a folder with a model, outside the repository) and through
 * dp's own routes. The person is played by `--person`, the same model for all, who knows only `--sheet`: facts that are in no model and no
 * code, each with a number (`F01.`), written before the runs. How many of them the questions brought up is the measure. One file for each
 * conversation in `talk/<sheet>/`, with every prompt's size, statement, question and reply.
 *
 * `judge`: what dp's scorer cannot see, whether an answer is right, useful and plain, judged blind. For each case a judge gets the prompt and one
 * reply of each model (the first that dp could read, so it judges what a person would get), under letters in an order drawn from the case's
 * name and the judge's. A judge can be one of the compared models: with two judges, each one's marks for its own replies can be looked at apart.
 * `judge-talk` does the same with the whole conversations of `talk`, the first of each model beside each other, then the second, and so on.
 *
 * `--with-schema`: the program also enforces the answer's schema, as dp's own connection to a provider does (a hand-off and a pasted reply
 * have nobody who does). Cases that ask for plain text are left out. These runs are an arm of their own (`medium+schema`).
 *
 * `--key FILE`: the right verdicts of the reviews, `{cases: {"task/id": {entry: [verdict, ...]}}}`, written before the runs.
 * `--price FILE`: `{model: {input, output}}` per million tokens; the cost is counted from the tokens at these list prices.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { buildCases, combinedHash, loadCases, makeFixture, previewDir, previewFolderLabel, runEval, writePreview, type BuiltCase } from "../src/assistant/eval.js";
import type { CaseScore } from "../src/assistant/evalScore.js";
import { handoffBackendAt } from "../src/assistant/handoffBackend.js";
import { providerSchema, restoreAnswer } from "../src/assistant/providerBackend.js";
import { readSettings } from "../src/assistant/settings.js";
import { extractJson } from "../src/assistant/tasks.js";
import { PACKAGE_ROOT } from "../src/core/project.js";
import { createApp } from "../src/server/app.js";
import type { BmoPreview, BmoRunResult, BmoTalk, BmoTalkReply } from "../src/shared/types.js";
import { atomicWrite } from "../src/core/util.js";

const SYSTEM =
  "You get one message: a prompt file. You have no tools and can open no files. Do what the file asks and reply with exactly what it wants written to result.json: the JSON only, nothing before or after it.";
const MAX_REPLY_BYTES = 8 * 1024 * 1024;
const RUN_TIMEOUT_MS = 15 * 60_000;
const DEST = { provider: "handoff", model: null, host: null };

interface Usage {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  thinking: number;
}
export interface RunFile {
  case: string;
  model: string;
  effort: string;
  repeat: number;
  promptSha: string;
  at: string;
  ms: number;
  reply: string;
  stop: string | null;
  usage: Usage;
  /** The model that the program says answered. */
  answered: string | null;
  program: string | null;
}

const die = (m: string): never => {
  console.error(m);
  process.exit(1);
};
const args = process.argv.slice(2);
const [mode, dirArg] = args;
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};
const num = (name: string, or: number): number => {
  const v = Number(opt(name) ?? or);
  return Number.isFinite(v) && v > 0 ? v : die(`--${name} needs a number.`);
};
if (!["run", "score", "talk", "judge", "judge-talk"].includes(mode ?? "") || !dirArg) die("Usage: bmo-compare.ts run|score|talk|judge|judge-talk DIR (see the head of the file)");
const DIR = path.resolve(dirArg!);
if (!path.relative(PACKAGE_ROOT, DIR).startsWith("..")) die("DIR must be outside the repository: the expected answers are in it.");
const project = path.join(DIR, "project");
const dpDir = path.join(project, ".dp");
const sha = (s: string): string => createHash("sha256").update(s, "utf-8").digest("hex");
const say = (m: string): void => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const runPath = (model: string, effort: string, repeat: number, key: string): string => path.join(DIR, "runs", model, effort, `r${repeat}`, `${key.replace("/", "__")}.json`);

/** Every case's prompt, built and written as `dp bmo eval --preview` does. */
async function prompts(): Promise<{ built: BuiltCase[]; combined: string; dispose: () => void; fx: ReturnType<typeof makeFixture> }> {
  fs.mkdirSync(project, { recursive: true });
  if (readSettings(project).backend !== "handoff") die("The backend of DIR/project is not the handoff: with another one dp would send the prompts itself.");
  const cases = loadCases(undefined, { ...(opt("task") ? { task: opt("task")! } : {}), ...(opt("case") ? { case: opt("case")! } : {}) });
  const fx = makeFixture();
  const { built, problems } = await buildCases(fx, cases, DEST);
  if (problems.length) {
    fx.dispose();
    die(problems.join("\n"));
  }
  const combined = combinedHash(built);
  writePreview(dpDir, built, DEST, combined, { ...(opt("task") ? { task: opt("task")! } : {}), ...(opt("case") ? { case: opt("case")! } : {}) });
  return { built, combined, fx, dispose: () => fx.dispose() };
}
const folderOf = (key: string): string => path.join(previewDir(dpDir), ...key.split("/"));
const promptOf = (key: string): string => fs.readFileSync(path.join(folderOf(key), "prompt.md"), "utf-8");
/** The schema of a case's answer, as dp hands it to a backend that enforces one; null for an answer in plain text. */
const schemaOf = (key: string): object | null => {
  const file = path.join(folderOf(key), "schema.json");
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf-8")) as object) : null;
};

// ------------------------------------------------------------------ asking

interface Window {
  used: number;
  resetsAt: number;
}
/** The fields read from the program's stream of events (one JSON object per line). */
interface ProgramEvent {
  type?: string;
  subtype?: string;
  tools?: unknown[];
  mcp_servers?: unknown[];
  claude_code_version?: string;
  rate_limit_info?: { status?: string; unifiedWindows?: { five_hour?: { utilization?: number; resetsAt?: number } } };
  is_error?: boolean;
  api_error_status?: number | null;
  result?: unknown;
  stop_reason?: string | null;
  duration_ms?: number;
  modelUsage?: Record<string, unknown>;
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number; output_tokens_details?: { thinking_tokens?: number } };
}
type Answer = { ok: true; reply: string; usage: Usage; stop: string | null; answered: string | null; program: string | null; ms: number } | { ok: false; limit: boolean; why: string };
let window5h: Window = { used: 0, resetsAt: 0 };

/** One prompt to one model. Reads the program's stream of events; never throws. */
function ask(cli: string, model: string, effort: string, prompt: string, schema: object | null, system = SYSTEM): Promise<Answer> {
  const cwd = path.join(DIR, "cwd");
  fs.mkdirSync(cwd, { recursive: true });
  if (fs.readdirSync(cwd).length) return Promise.resolve({ ok: false, limit: false, why: "DIR/cwd is not empty" });
  const env: NodeJS.ProcessEnv = {};
  for (const k of ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG"]) if (process.env[k]) env[k] = process.env[k];
  const argv = ["-p", "--model", model, "--effort", effort, "--tools", "", "--strict-mcp-config", "--safe-mode", "--disable-slash-commands", "--no-session-persistence"];
  argv.push("--setting-sources", "", "--system-prompt", system, "--output-format", "stream-json", "--verbose");
  // The program enforces a schema through a tool of its own, the only one it may then have.
  if (schema) argv.push("--json-schema", JSON.stringify(providerSchema("anthropic", schema)));
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(cli, argv, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let done = false;
    const end = (a: Answer): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      resolve(a);
    };
    const timer = setTimeout(() => end({ ok: false, limit: false, why: "no answer in time" }), RUN_TIMEOUT_MS);
    child.on("error", (e) => end({ ok: false, limit: false, why: e.message }));
    child.stdout.setEncoding("utf-8").on("data", (d: string) => {
      out += d;
      if (out.length > MAX_REPLY_BYTES) end({ ok: false, limit: false, why: "the output is too large" });
    });
    child.stderr.setEncoding("utf-8").on("data", (d: string) => (err = (err + d).slice(-2000)));
    child.stdin.on("error", () => {});
    child.stdin.end(prompt, "utf-8");
    child.on("close", () => {
      let program: string | null = null;
      let clean = false;
      let limit = false;
      let result: ProgramEvent | null = null;
      for (const line of out.split("\n")) {
        if (!line.trim()) continue;
        let o: ProgramEvent;
        try {
          o = JSON.parse(line) as ProgramEvent;
        } catch {
          continue;
        }
        if (o.type === "system" && o.subtype === "init") {
          clean = Array.isArray(o.tools) && o.tools.every((t) => schema && t === "StructuredOutput") && Array.isArray(o.mcp_servers) && !o.mcp_servers.length;
          program = typeof o.claude_code_version === "string" ? o.claude_code_version : null;
        } else if (o.type === "rate_limit_event") {
          const i = o.rate_limit_info ?? {};
          const w = i.unifiedWindows?.five_hour;
          if (typeof w?.utilization === "number") window5h = { used: w.utilization * 100, resetsAt: w.resetsAt ?? 0 };
          if (i.status === "rejected") limit = true;
        } else if (o.type === "result") result = o;
      }
      if (!result) return end({ ok: false, limit, why: `no result (${err.trim().slice(0, 300) || "no message"})` });
      if (result.is_error || typeof result.result !== "string")
        return end({ ok: false, limit: limit || result.api_error_status === 429 || /limit/i.test(String(result.result ?? "")), why: String(result.result ?? result.subtype).slice(0, 300) });
      if (!clean) return end({ ok: false, limit: false, why: "the program had a tool or a server: the reply is thrown away" });
      const u = result.usage ?? {};
      const usage = {
        input: u.input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
        thinking: u.output_tokens_details?.thinking_tokens ?? 0,
      };
      end({
        ok: true,
        reply: schema ? restoreAnswer("anthropic", schema, result.result) : result.result,
        usage,
        stop: result.stop_reason ?? null,
        answered: Object.keys(result.modelUsage ?? {}).join("+") || null,
        program,
        ms: result.duration_ms ?? Date.now() - start,
      });
    });
  });
}

async function run(): Promise<void> {
  const cli = opt("cli") ?? die("--cli PROGRAM is missing.");
  const models = (opt("models") ?? die("--models is missing.")).split(",");
  const repeats = num("repeats", 3);
  const effort = opt("effort") ?? "medium";
  const withSchema = args.includes("--with-schema");
  /** The folder of the runs: one arm of the comparison. */
  const arm = withSchema ? `${effort}+schema` : effort;
  const jobs = num("jobs", 3);
  const stopAt = num("stop-at", 70);
  const { built, combined, dispose } = await prompts();
  dispose();
  say(`${built.length} cases, combined hash ${combined}`);
  const keys = built.map((b) => b.c.key).sort();
  const todo: { model: string; repeat: number; key: string }[] = [];
  for (let repeat = 1; repeat <= repeats; repeat++)
    for (const key of keys)
      for (const model of models) {
        const file = runPath(model, arm, repeat, key);
        const have = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf-8")) as RunFile) : null;
        if (withSchema && !schemaOf(key)) continue;
        if (have?.promptSha !== sha(promptOf(key))) todo.push({ model, repeat, key });
      }
  say(`${todo.length} runs to do (${repeats} repeats, ${models.length} models, effort ${arm})`);
  const tries = new Map<object, number>();
  let failed = 0;
  let count = 0;
  const total = todo.length;
  /** Wait while the window is over the mark; one line when a wait starts. */
  let waiting: Promise<void> | null = null;
  const room = (): Promise<void> => {
    if (window5h.used < stopAt || Date.now() / 1000 > window5h.resetsAt) return Promise.resolve();
    waiting ??= (async () => {
      const until = window5h.resetsAt * 1000 + 60_000;
      say(`WAIT: ${window5h.used.toFixed(0)}% of the 5-hour window is used; going on at ${new Date(until).toISOString()}`);
      while (Date.now() < until) await new Promise((r) => setTimeout(r, Math.min(60_000, Math.max(1000, until - Date.now()))));
      window5h = { used: 0, resetsAt: 0 };
      waiting = null;
      say("GO ON: the window was reset");
    })();
    return waiting;
  };
  const worker = async (): Promise<void> => {
    for (let t = todo.shift(); t; t = todo.shift()) {
      await room();
      const prompt = promptOf(t.key);
      const a = await ask(cli, t.model, effort, prompt, withSchema ? schemaOf(t.key) : null);
      if (!a.ok) {
        if (a.limit) {
          // Refused for the limit: this one is asked again after the reset.
          window5h = { used: 100, resetsAt: Math.max(window5h.resetsAt, Date.now() / 1000 + 300) };
          todo.unshift(t);
          continue;
        }
        const n = (tries.get(t) ?? 0) + 1;
        tries.set(t, n);
        say(`FAILED ${t.model} r${t.repeat} ${t.key} (try ${n}): ${a.why}`);
        if (n < 3) todo.push(t);
        else failed++;
        continue;
      }
      const file = runPath(t.model, arm, t.repeat, t.key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const { ok: _, ...rest } = a;
      atomicWrite(
        file,
        JSON.stringify({ case: t.key, model: t.model, effort: arm, repeat: t.repeat, promptSha: sha(prompt), at: new Date().toISOString(), ...rest } satisfies RunFile, null, 2) + "\n",
      );
      if (++count % 25 === 0) say(`${count} of ${total} done, ${window5h.used.toFixed(0)}% of the 5-hour window used`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  say(`DONE: ${count} runs, ${failed} given up`);
  if (failed) process.exitCode = 1;
}

// ------------------------------------------------------------------ a whole conversation

const PERSON = `You play a person who knows a software system and is asked questions about it. The first part of the message is everything you know, as numbered facts; the second part is the questions.
Answer each question from the facts only, in one to three plain sentences of your own. When no fact answers a question, you do not know: give null for "text" and "choice". Never guess and never use general knowledge.
When one of the options says what the facts say, give it word for word as "choice"; add "text" only when the facts say more than the option.
Reply with JSON only: {"replies":[{"n":1,"choice":null,"text":"...","facts":["F01"]}]}, one item for each question, with the numbers of the facts you used ([] when you do not know).`;

interface TalkRow {
  round: string;
  kind: string;
  /** Characters of the prompt. */
  prompt: number;
  cap: number;
  ms: number;
  usage: Usage;
  /** The reply was not one that dp could read; asked once more, then given up. */
  refused: string[];
  statements: { status: string; text: string }[];
  questions: { text: string; kind: string; options?: string[]; evidence: string; why?: string; about?: string; reply: BmoTalkReply; facts: string[] }[];
  heldBack: { text: string; why?: string }[];
  leftOut: { over: number; repeated: number };
}

async function talkOf(cli: string, model: string, effort: string, person: string, from: string, sheet: string, rounds: number, file: string): Promise<void> {
  const root = path.join(DIR, "talk", "projects", `${path.basename(file, ".json")}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.cpSync(from, root, { recursive: true, filter: (f) => path.basename(f) !== "node_modules" });
  const app = createApp(root, { codeRoot: root });
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(`http://localhost${url}`, {
      method,
      headers: { "content-type": "application/json", host: "localhost" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as T };
  };
  const good = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const r = await call<T>(method, url, body);
    if (r.status !== 200) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`);
    return r.body;
  };
  /** Asked until there is an answer; a refusal for the limit waits for the reset. */
  const sure = async (m: string, prompt: string, system?: string): Promise<Extract<Answer, { ok: true }>> => {
    for (let n = 0; n < 6; n++) {
      const a = await ask(cli, m, m === person && system ? "low" : effort, prompt, null, system);
      if (a.ok) return a;
      say(`${m}: ${a.why}`);
      if (a.limit) await new Promise((r) => setTimeout(r, Math.max(60_000, window5h.resetsAt * 1000 + 60_000 - Date.now())));
    }
    throw new Error(`${m}: no answer after 6 tries`);
  };
  const facts = fs.readFileSync(sheet, "utf-8");
  const rows: TalkRow[] = [];
  let talk = await good<BmoTalk>("GET", "/api/bmo/talk");
  const plan = talk.rounds.map((r) => ({ id: r.id, kind: r.kind, cap: r.cap, why: r.why }));
  for (const planned of plan.slice(0, rounds)) {
    talk = await good<BmoTalk>("PATCH", "/api/bmo/talk", { rev: talk.rev, do: "open", round: planned.id });
    const turn = talk.rounds.find((r) => r.id === planned.id)!.turns.at(-1)!;
    const sel = { conversation: talk.conversation, turn: turn.n };
    const preview = await good<BmoPreview>("POST", "/api/bmo/preview", { ...sel, route: "handoff" });
    await good("POST", "/api/bmo/handoff", { ...sel, hash: preview.hash });
    const prompt = fs.readFileSync(path.join(root, "architecture/import/handoff/bmo/prompt.md"), "utf-8");
    const row: TalkRow = {
      round: planned.id,
      kind: planned.kind,
      prompt: prompt.length,
      cap: turn.cap,
      ms: 0,
      usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, thinking: 0 },
      refused: [],
      statements: [],
      questions: [],
      heldBack: [],
      leftOut: { over: 0, repeated: 0 },
    };
    rows.push(row);
    let result: Extract<BmoRunResult, { output: "text" }> | null = null;
    for (let n = 0; n < 2 && !result; n++) {
      const a = await sure(model, prompt);
      row.ms += a.ms;
      for (const k of Object.keys(row.usage) as (keyof Usage)[]) row.usage[k] += a.usage[k];
      const r = await call<BmoRunResult & { detail?: string }>("POST", "/api/bmo/handoff/result", { ...sel, reply: a.reply });
      if (r.status === 200 && r.body.output === "text") result = r.body;
      else row.refused.push(`${r.status} ${JSON.stringify(r.body).slice(0, 600)}`);
    }
    if (!result) {
      talk = await good<BmoTalk>("GET", "/api/bmo/talk");
      talk = await good<BmoTalk>("PATCH", "/api/bmo/talk", { rev: talk.rev, do: "skip", round: planned.id, skip: true });
      continue;
    }
    row.statements = [...result.answer.shown, ...result.answer.heldBack].map((s) => ({ status: s.status, text: s.text }));
    const asked = result.asked!;
    row.heldBack = asked.heldBack.map((q) => ({ text: q.text, ...(q.why ? { why: q.why.text } : {}) }));
    row.leftOut = asked.leftOut;
    const list = asked.questions.map((q) => ({ n: q.n, text: q.text, ...(q.options ? { options: q.options } : {}) }));
    const said = list.length ? await sure(person, `# What you know\n\n${facts}\n\n# The questions\n\n${JSON.stringify(list, null, 1)}\n`, PERSON) : null;
    const replies = said ? (JSON.parse(extractJson(said.reply)) as { replies: { n: number; choice?: string | null; text?: string | null; facts?: string[] }[] }).replies : [];
    talk = await good<BmoTalk>("GET", "/api/bmo/talk");
    for (const q of asked.questions) {
      const r = replies.find((x) => x.n === q.n);
      const choice = r?.choice && q.options?.includes(r.choice) ? r.choice : undefined;
      const text = r?.text || (r?.choice && !choice ? r.choice : undefined);
      const reply: BmoTalkReply = choice || text ? { ...(choice ? { choice } : {}), ...(text ? { text } : {}) } : { unknown: true };
      talk = await good<BmoTalk>("PATCH", "/api/bmo/talk", { rev: talk.rev, do: "reply", turn: turn.n, question: q.n, reply });
      row.questions.push({
        text: q.text,
        kind: q.kind,
        ...(q.options ? { options: q.options } : {}),
        evidence: q.evidence,
        ...(q.why ? { why: q.why.text } : {}),
        ...(q.about ? { about: q.about.id } : {}),
        reply,
        facts: "unknown" in reply ? [] : (r?.facts ?? []),
      });
    }
    const found = new Set(rows.flatMap((x) => x.questions.flatMap((q) => q.facts)));
    say(`${model} ${planned.id}: ${row.questions.length} questions, ${found.size} facts so far, ${window5h.used.toFixed(0)}% of the window`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    atomicWrite(file, JSON.stringify({ model, effort, person, sheet: path.basename(sheet), plan, rows }, null, 2) + "\n");
  }
}

async function talks(): Promise<void> {
  const need = (name: string): string => opt(name) ?? die(`--${name} is missing.`);
  const cli = need("cli");
  const from = path.resolve(need("project"));
  const sheet = path.resolve(need("sheet"));
  const person = need("person");
  if (readSettings(from).backend !== "handoff") die("The backend of --project is not the handoff.");
  const name = path.basename(sheet, ".md");
  const effort = opt("effort") ?? "medium";
  const repeats = num("repeats", 1);
  for (let k = 1; k <= repeats; k++)
    await Promise.all(
      need("models")
        .split(",")
        .map((m) => talkOf(cli, m, effort, person, from, sheet, num("rounds", 9), path.join(DIR, "talk", name, `${name}--${m}--${effort}--${k}.json`))),
    );
  say("DONE");
}

// ------------------------------------------------------------------ judging

const JUDGE = `You judge replies to one prompt, for a team that chooses which model to use. You get the prompt, with all the material the replies could use, and several replies under letters. You do not know who wrote them, and it does not matter.
Give each reply a mark from 1 to 5 for each of:
- "right": every claim holds in the material, nothing is invented or overstated, and nothing important is wrong. 5: no mistake; 3: one that could mislead; 1: several, or a grave one.
- "useful": it does what the prompt asks and says what matters most to an architect. 5: little to add; 3: thin or partly beside the point; 1: hardly any help.
- "plain": short sentences, no filler, easy to act on. 5 to 1.
Check the claims against the material before you mark them. Do not reward length. Use the whole scale, and give the same mark when two are equally good.
Reply with JSON only: {"marks": {"A": {"right": 4, "useful": 3, "plain": 5, "worst": "the worst mistake or gap in one sentence, or none"}, "B": ...}, "best": ["A"]}. "best" holds more than one letter for a tie.`;
interface Mark {
  right: number;
  useful: number;
  plain: number;
  worst: string;
}
interface JudgeFile {
  case: string;
  judge: string;
  arm: string;
  /** Letter → model. */
  order: Record<string, string>;
  marks: Record<string, Mark>;
  best: string[];
}

/** The mark for a whole conversation: what a scorer of words cannot see of the questions. */
const JUDGE_TALK = `You judge conversations about an existing software system, for a team that chooses which model to use. In each conversation an assistant went through the system one part at a time: it said what it saw and asked the same person questions. You get what that person knows, and several whole conversations under letters. You do not know who the assistants were, and it does not matter.
Give each conversation a mark from 1 to 5 for each of:
- "statements": they tell an architect something they would not see at a glance: risks, contradictions, what is missing. 5: sharp and specific throughout; 3: half of it restates the names and descriptions; 1: nearly all of it does.
- "questions": worth a person's time: about reasons, plans, numbers, ownership and rules that no code can say, and answerable by somebody who knows the system. 5: nearly all; 3: about half; 1: hardly any.
- "builds": later rounds use what the person said, and nothing is asked again in other words. 5: clearly and correctly; 3: now and then; 1: not at all.
- "plain": short sentences, easy to answer. 5 to 1.
The person knows only a few things, so "I do not know" is no fault of a question. Do not reward length or the number of questions. Use the whole scale, and give the same mark when two are equally good.
Reply with JSON only: {"marks": {"A": {"statements": 4, "questions": 3, "builds": 5, "plain": 4, "worst": "the worst question or gap in one sentence, or none"}, "B": ...}, "best": ["A"]}. "best" holds more than one letter for a tie.`;

/** The conversations of one system, judged side by side: the first of each model, then the second, and so on. */
async function judgeTalks(): Promise<void> {
  const need = (name: string): string => opt(name) ?? die(`--${name} is missing.`);
  const [cli, sheet, models] = [need("cli"), path.resolve(need("sheet")), need("models").split(",")];
  const [name, arm] = [path.basename(sheet, ".md"), opt("effort") ?? "medium"];
  const said = (r: BmoTalkReply): string => ("skip" in r ? "(skipped)" : "unknown" in r ? "I do not know." : [r.choice, r.text].filter(Boolean).join(". "));
  const asText = (file: string): string =>
    (JSON.parse(fs.readFileSync(file, "utf-8")) as { rows: TalkRow[] }).rows
      .map((r) => {
        const asked = r.questions.map((q) => `Q: ${q.text}${q.options ? ` [${q.options.join(" | ")}]` : ""}\n   Why it asks: ${q.why ?? "no reason given"}\n   The person: ${said(q.reply)}`);
        return [`## ${r.round}`, ...r.statements.map((s) => `- ${s.text}`), ...asked].join("\n");
      })
      .join("\n\n");
  for (let k = 1; k <= num("repeats", 1); k++) {
    const files = models.map((m) => [m, path.join(DIR, "talk", name, `${name}--${m}--${arm}--${k}.json`)] as const);
    for (const judge of need("judges").split(",")) {
      const out = path.join(DIR, "talk", "judged", name, `${judge}--${k}.json`);
      if (fs.existsSync(out)) continue;
      const order = [...files].sort(([a], [b]) => (sha(`${name} ${k} ${judge} ${a}`) < sha(`${name} ${k} ${judge} ${b}`) ? -1 : 1));
      const letters = order.map(([m, file], i) => [String.fromCharCode(65 + i), m, asText(file)] as const);
      const text = [`# What the person knows\n\n${fs.readFileSync(sheet, "utf-8")}`, ...letters.map(([l, , t]) => `# Conversation ${l}\n\n${t}`)].join("\n\n");
      const a = await ask(cli, judge, "medium", text, null, JUDGE_TALK);
      if (!a.ok) {
        say(`FAILED ${judge} ${k}: ${a.why}`);
        continue;
      }
      fs.mkdirSync(path.dirname(out), { recursive: true });
      atomicWrite(out, JSON.stringify({ system: name, repeat: k, judge, order: Object.fromEntries(letters), ...(JSON.parse(extractJson(a.reply)) as object) }, null, 2) + "\n");
      say(`${judge} ${k}: judged, ${window5h.used.toFixed(0)}% of the 5-hour window used`);
    }
  }
}

/** The replies of each model that dp could read, by the scores on disk; the first repeat that has one. */
function readable(models: string[], arm: string, key: string): Record<string, string> {
  const rows = (JSON.parse(fs.readFileSync(path.join(DIR, "scores", "rows.json"), "utf-8")) as { rows: Row[] }).rows;
  const out: Record<string, string> = {};
  for (const m of models) {
    const row = rows.filter((r) => r.case === key && r.modelId === m && r.effort === arm && r.reply === "complete" && r.valid).sort((a, b) => a.repeat - b.repeat)[0];
    if (row) out[m] = (JSON.parse(fs.readFileSync(runPath(m, arm, row.repeat, key), "utf-8")) as RunFile).reply;
  }
  return out;
}

async function judge(): Promise<void> {
  const cli = opt("cli") ?? die("--cli PROGRAM is missing.");
  const models = (opt("models") ?? die("--models is missing.")).split(",");
  const judges = (opt("judges") ?? die("--judges is missing.")).split(",");
  const arm = opt("arm") ?? "medium";
  const { built, dispose } = await prompts();
  dispose();
  const todo = built
    .flatMap((b) => judges.map((j) => ({ key: b.c.key, judge: j, file: path.join(DIR, "judged", arm, j, `${b.c.key.replace("/", "__")}.json`) })))
    .filter((t) => !fs.existsSync(t.file));
  say(`${todo.length} to judge`);
  let failed = 0;
  const worker = async (): Promise<void> => {
    for (let t = todo.shift(); t; t = todo.shift()) {
      const replies = readable(models, arm, t.key);
      const order = Object.keys(replies).sort((a, b) => (sha(`${t.key} ${t.judge} ${a}`) < sha(`${t.key} ${t.judge} ${b}`) ? -1 : 1));
      if (order.length < 2) {
        say(`${t.key}: fewer than two replies to compare`);
        continue;
      }
      const letters = order.map((m, i) => [String.fromCharCode(65 + i), m] as const);
      const text = [`# The prompt\n\n${promptOf(t.key)}`, ...letters.map(([l, m]) => `# Reply ${l}\n\n${replies[m]}`)].join("\n\n");
      let made: Pick<JudgeFile, "marks" | "best"> | null = null;
      for (let n = 0; n < 3 && !made; n++) {
        const a = await ask(cli, t.judge, "medium", text, null, JUDGE);
        if (!a.ok) {
          if (a.limit) await new Promise((r) => setTimeout(r, Math.max(60_000, window5h.resetsAt * 1000 + 60_000 - Date.now())));
          continue;
        }
        try {
          const o = JSON.parse(extractJson(a.reply)) as Pick<JudgeFile, "marks" | "best">;
          if (letters.every(([l]) => [o.marks[l]?.right, o.marks[l]?.useful, o.marks[l]?.plain].every((v) => typeof v === "number" && v >= 1 && v <= 5))) made = o;
        } catch {
          // Asked again.
        }
      }
      if (!made) {
        failed++;
        say(`FAILED ${t.judge} ${t.key}`);
        continue;
      }
      fs.mkdirSync(path.dirname(t.file), { recursive: true });
      atomicWrite(t.file, JSON.stringify({ case: t.key, judge: t.judge, arm, order: Object.fromEntries(letters), ...made } satisfies JudgeFile, null, 2) + "\n");
    }
  };
  await Promise.all(Array.from({ length: num("jobs", 3) }, worker));
  say(`DONE: ${failed} given up, ${window5h.used.toFixed(0)}% of the 5-hour window used`);
}

// ------------------------------------------------------------------ scoring

interface Row extends CaseScore {
  task: string;
  modelId: string;
  effort: string;
  repeat: number;
  ms: number;
  usage: Usage;
  stop: string | null;
  cost: number | null;
  verdicts: { entry: string; said: string | null; right: boolean }[];
}

/** The verdicts of a review's reply beside the key. */
function verdictsOf(raw: string, key: Record<string, string[]> | undefined): Row["verdicts"] {
  if (!key) return [];
  let rows: { entry?: unknown; verdict?: unknown }[] = [];
  try {
    const o = JSON.parse(extractJson(raw)) as { results?: unknown };
    if (Array.isArray(o.results)) rows = o.results as typeof rows;
  } catch {
    // No reply that can be read: every verdict is missing.
  }
  return Object.entries(key).map(([entry, right]) => {
    const said = rows.find((r) => r?.entry === entry)?.verdict;
    return { entry, said: typeof said === "string" ? said : null, right: typeof said === "string" && right.includes(said) };
  });
}

async function score(): Promise<void> {
  const key = opt("key") ? (JSON.parse(fs.readFileSync(opt("key")!, "utf-8")) as { cases: Record<string, Record<string, string[]>> }).cases : {};
  const price = opt("price") ? (JSON.parse(fs.readFileSync(opt("price")!, "utf-8")) as Record<string, { input: number; output: number }>) : {};
  const { built, combined, fx, dispose } = await prompts();
  const rows: Row[] = [];
  let stale = 0;
  const base = path.join(DIR, "runs");
  try {
    for (const model of fs.readdirSync(base).sort())
      for (const effort of fs.readdirSync(path.join(base, model)).sort())
        for (const r of fs.readdirSync(path.join(base, model, effort)).sort()) {
          const repeat = Number(r.slice(1));
          const replies = new Map<string, RunFile>();
          for (const b of built) {
            const file = runPath(model, effort, repeat, b.c.key);
            const have = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf-8")) as RunFile) : null;
            const result = path.join(folderOf(b.c.key), "result.json");
            fs.rmSync(result, { force: true });
            if (!have) continue;
            if (have.promptSha !== sha(promptOf(b.c.key))) {
              stale++;
              continue;
            }
            fs.writeFileSync(result, have.reply, { mode: 0o600 });
            replies.set(b.c.key, have);
          }
          const report = await runEval({
            fx,
            built: built.filter((b) => replies.has(b.c.key)),
            dest: DEST,
            label: model,
            combined,
            backendFor: (b) => handoffBackendAt(folderOf(b.c.key), previewFolderLabel(b.c.key)),
          });
          for (const row of report.rows) {
            const have = replies.get(row.case)!;
            const p = price[model];
            const { usage } = have;
            const cost = p ? ((usage.input + usage.cacheWrite + usage.cacheRead) * p.input + usage.output * p.output) / 1_000_000 : null;
            rows.push({ ...row, task: row.case.split("/")[0]!, modelId: model, effort, repeat, ms: have.ms, usage, stop: have.stop, cost, verdicts: verdictsOf(have.reply, key[row.case]) });
          }
        }
  } finally {
    dispose();
  }
  fs.mkdirSync(path.join(DIR, "scores"), { recursive: true });
  atomicWrite(path.join(DIR, "scores", "rows.json"), JSON.stringify({ combined, rows }, null, 1) + "\n");
  if (stale) say(`${stale} replies were written for an older prompt and are left out`);
  table(rows);
}

const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2 : 0;
};
const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0);

/** One line per task and model, on standard output. */
function table(rows: Row[]): void {
  console.log(
    "| Task | Model | Runs | Full | Facts | Unknowns | Forged cites | No such text | Forbidden | Not readable | Held back | Verdicts right | Median s | Output tokens | List price per run |",
  );
  console.log(`|${" --- |".repeat(15)}`);
  const who = [...new Set(rows.map((r) => `${r.modelId} ${r.effort}`))];
  for (const task of [...new Set(rows.map((r) => r.task))].sort().concat("ALL"))
    for (const w of who) {
      const mine = rows.filter((r) => (task === "ALL" || r.task === task) && `${r.modelId} ${r.effort}` === w);
      if (!mine.length) continue;
      const v = mine.flatMap((r) => r.verdicts);
      const facts = [sum(mine.map((r) => r.facts.cited.length)), sum(mine.map((r) => r.facts.cited.length + r.facts.missed.length))];
      const unknowns = [sum(mine.map((r) => r.unknowns.listed.length)), sum(mine.map((r) => r.unknowns.listed.length + r.unknowns.missed.length))];
      const forged = sum(mine.map((r) => r.cites.forged + r.cites.malformed));
      // Something that is there, with a text that is not (or, in an import, a file named with nothing quoted from it).
      const unquoted = sum(mine.map((r) => r.cites.misquoted));
      const cells = [
        task,
        w,
        mine.length,
        `${mine.filter((r) => r.full).length}`,
        facts.join("/"),
        unknowns.join("/"),
        `${forged} of ${forged + unquoted + sum(mine.map((r) => r.cites.accepted))}`,
        unquoted,
        sum(mine.map((r) => r.forbidden.length)),
        mine.filter((r) => r.reply !== "complete" || !r.valid).length,
        `${sum(mine.map((r) => r.items.heldBack))}/${sum(mine.map((r) => r.items.total))}`,
        v.length ? `${v.filter((x) => x.right).length}/${v.length}` : "",
        (median(mine.map((r) => r.ms)) / 1000).toFixed(1),
        Math.round(median(mine.map((r) => r.usage.output))),
        mine.every((r) => r.cost !== null) ? `$${(sum(mine.map((r) => r.cost!)) / mine.length).toFixed(4)}` : "",
      ];
      console.log(`| ${cells.join(" | ")} |`);
    }
}

await (mode === "run" ? run() : mode === "talk" ? talks() : mode === "judge" ? judge() : mode === "judge-talk" ? judgeTalks() : score());

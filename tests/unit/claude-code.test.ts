/** Claude Code as BMO's way to an LLM (COD-20): how dP finds and starts the claude program, what it may not do, and how its answers and errors are read. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { BmoRequest } from "../../src/assistant/backend.js";
import {
  acceptClaude,
  claudeAcceptance,
  claudeReady,
  isClaudeTested,
  CLAUDE_NOT_ACCEPTED,
  CLAUDE_NOT_FOUND,
  findClaude,
  forgetClaude,
  isClaudeAccepted,
  noteClaude,
} from "../../src/assistant/claudeAccept.js";
import { claudeForm, lookAtClaude, testChosenClaude, testClaude } from "../../src/assistant/claudeBackend.js";
import { runCommand } from "../../src/assistant/commandBackend.js";
import { knownWindow } from "../../src/assistant/contextWindow.js";
import { directBackend } from "../../src/assistant/providerBackend.js";
import {
  canRun,
  credentialFor,
  DEFAULT_MODEL,
  destination,
  estimateCost,
  needsNoKey,
  parseSettings,
  publicStatus,
  writeSettings,
  type BmoSettings,
  type Credentials,
} from "../../src/assistant/settings.js";
import { IMPORT_SCHEMA } from "../../src/import/schema.js";
import { CLAUDE_MODELS, CLAUDE_SIGNED_OUT } from "../../src/shared/claudeWords.js";
import { SIGNED_IN, SIGNED_OUT, standInClaude } from "./claudeFixture.js";
import { tmpDir } from "./helpers.js";

const noCreds: Credentials = { list: () => ({ credentials: [] }) as never, get: () => null as never };
const settings = (more: Record<string, unknown> = {}): BmoSettings => {
  const { settings: s, errors } = parseSettings({ enabled: true, backend: "direct", provider: "claude-code", ...more });
  expect(errors).toEqual([]);
  return s!;
};
const FORM = { $schema: "https://json-schema.org/draft/2020-12/schema", $id: "x", type: "object", properties: { a: { type: "string", minLength: 1 } }, required: ["a"], additionalProperties: false };
const question = (more: Partial<BmoRequest> = {}): BmoRequest => ({ system: "The fixed text.", user: "The question about @/etc/hosts and $(id).", maxOutputTokens: 2000, ...more }) as BmoRequest;

let root: string;
let claude: ReturnType<typeof standInClaude>;
beforeEach(() => {
  root = tmpDir();
  claude = standInClaude(path.join(tmpDir(), "bin"));
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  vi.stubEnv("DP_CLAUDE", claude.program);
});
afterEach(() => vi.unstubAllEnvs());

/** One run of the backend, as BMO makes it, on a folder where somebody chose Claude Code. */
const run = (req: Partial<BmoRequest> = {}, s = settings()) => {
  acceptClaude(root, { program: claude.program, version: "2.1.358" });
  return directBackend(s, noCreds, { root }).run(question(req));
};

describe("which program", () => {
  test("DP_CLAUDE names it, and then no other counts", () => {
    expect(findClaude(root)).toBe(claude.program);
    expect(findClaude(root, { DP_CLAUDE: "bin/claude", PATH: path.dirname(claude.program) })).toBeNull();
    expect(findClaude(root, { DP_CLAUDE: "/no/such/claude", PATH: path.dirname(claude.program) })).toBeNull();
  });
  test("else the PATH, without the entries that depend on a folder, then the folders of its installers", () => {
    const home = tmpDir();
    expect(findClaude(root, { PATH: `/no/such:${path.dirname(claude.program)}` })).toBe(claude.program);
    const here = process.cwd();
    try {
      process.chdir(path.dirname(claude.program));
      expect(findClaude(root, { PATH: ".:", HOME: home })).not.toBe("claude");
      expect(findClaude(root, { PATH: ".:", HOME: home })).not.toBe(claude.program);
    } finally {
      process.chdir(here);
    }
    const installed = standInClaude(path.join(home, ".local", "bin"));
    expect(findClaude(root, { PATH: "", HOME: home })).toBe(installed.program);
  });
  test("none that lies in the project or in a node_modules, although the PATH leads there", () => {
    const own = standInClaude(path.join(root, ".venv", "bin"));
    const npm = standInClaude(path.join(tmpDir(), "node_modules", ".bin"));
    const linked = path.join(tmpDir(), "linked");
    fs.symlinkSync(path.dirname(own.program), linked);
    const PATH = [path.dirname(own.program), linked, path.dirname(npm.program), path.dirname(claude.program)].join(":");
    expect(findClaude(root, { PATH })).toBe(claude.program);
    // A repository can hold a link to a program of this computer.
    const inside = path.join(root, "bin");
    fs.mkdirSync(inside);
    fs.symlinkSync(npm.program, path.join(inside, "claude"));
    expect(findClaude(root, { PATH: `${inside}:${path.dirname(claude.program)}` })).toBe(claude.program);
    const elsewhere = path.join(tmpDir(), "bin");
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(own.program, path.join(elsewhere, "claude"));
    expect(findClaude(root, { PATH: `${elsewhere}:${path.dirname(claude.program)}` })).toBe(claude.program);
  });
  test("a settings folder that is or holds the home folder is no project: what is installed there counts", () => {
    const top = tmpDir();
    const home = path.join(top, "someone");
    const own = standInClaude(path.join(home, ".local", "bin"));
    for (const at of [home, top]) {
      expect(findClaude(at, { PATH: "", HOME: home })).toBe(own.program);
      expect(findClaude(at, { PATH: path.dirname(own.program), HOME: home })).toBe(own.program);
    }
    // A project below the home folder is one.
    const project = path.join(home, "work");
    const brought = standInClaude(path.join(project, "bin"));
    expect(findClaude(project, { PATH: path.dirname(brought.program), HOME: home })).toBe(own.program);
  });
  test("a file that cannot be started is none", () => {
    fs.chmodSync(claude.program, 0o644);
    expect(findClaude(root)).toBeNull();
    expect(claudeReady(root)).toEqual({ ok: false, reason: CLAUDE_NOT_FOUND });
  });
});

describe("chosen on this computer", () => {
  test("it counts for the folder and the program it was chosen for, and no other", () => {
    expect(claudeReady(root)).toEqual({ ok: false, reason: CLAUDE_NOT_ACCEPTED });
    acceptClaude(root);
    expect(claudeReady(root)).toEqual({ ok: true, program: claude.program });
    expect(claudeReady(tmpDir()).ok).toBe(false);
    expect(claudeReady(undefined).ok).toBe(false);
    vi.stubEnv("DP_CLAUDE", standInClaude(path.join(tmpDir(), "other")).program);
    expect(claudeReady(root)).toEqual({ ok: false, reason: CLAUDE_NOT_ACCEPTED });
  });
  test("choosing it is the OK; settings that a folder brought along get none from another change", () => {
    const brought = settings();
    noteClaude(root, brought, settings({ passBudgetTokens: 5000 }));
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
    noteClaude(root, brought, brought, { named: true }); // named in this very change
    expect(isClaudeAccepted(root, claude.program)).toBe(true);
    noteClaude(root, brought, settings({ passBudgetTokens: 5000 }));
    expect(isClaudeAccepted(root, claude.program)).toBe(true);
    noteClaude(root, brought, { ...brought, backend: "handoff" });
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
    // Named beside another way in a folder from elsewhere: a change of the way alone is no yes.
    noteClaude(root, { ...brought, backend: "handoff" }, brought);
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
    noteClaude(root, { ...brought, provider: "ollama" }, brought, { closed: true });
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
    noteClaude(root, { ...brought, provider: "ollama" }, brought);
    expect(isClaudeAccepted(root, claude.program)).toBe(true);
    noteClaude(root, brought, { ...brought, provider: "ollama" });
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
  });
  test("settings that cannot be read say nothing about who chose it", () => {
    noteClaude(root, null, settings());
    expect(isClaudeAccepted(root, claude.program)).toBe(false);
  });
  test("the status names no acceptance for another way", () => {
    acceptClaude(root);
    expect(claudeAcceptance(root, settings())).toMatchObject({ accepted: true });
    expect(claudeAcceptance(root, { backend: "handoff", provider: "claude-code" })).toBeNull();
    expect(claudeAcceptance(root, { backend: "direct", provider: "anthropic" })).toBeNull();
    forgetClaude(root);
    expect(claudeAcceptance(root, settings())).toMatchObject({ accepted: false });
  });
});

describe("the settings", () => {
  test.each([
    ["endpoint", "http://127.0.0.1:1"],
    ["credential", "key"],
    ["allowCustomEndpoint", true],
  ])("take no %s", (k, v) => {
    const { settings: s, errors } = parseSettings({ enabled: true, backend: "direct", provider: "claude-code", [k]: v });
    expect(s).toBeUndefined();
    expect(errors).toEqual([{ pointer: `/${k}`, message: expect.stringContaining("no address and no credential") }]);
  });
  test("need no key, go to no host and cost nothing by the million tokens", () => {
    const s = settings({ pricePerMTok: { input: 3, output: 15 } });
    expect([needsNoKey(s), destination(s), credentialFor(s, noCreds), estimateCost(s, 1_000_000)]).toEqual([true, null, null, null]);
    expect(publicStatus(s, noCreds)).toMatchObject({
      provider: "claude-code",
      model: DEFAULT_MODEL["claude-code"],
      host: null,
      credential: null,
      hasCredential: true,
      window: { tokens: 1_000_000, source: "table" },
    });
  });
  test("can run once it was chosen here, and never for a caller that names no folder", () => {
    expect(canRun(settings(), noCreds, root)).toEqual({ ok: false, reason: CLAUDE_NOT_ACCEPTED });
    acceptClaude(root);
    expect(canRun(settings(), noCreds, root)).toEqual({ ok: true });
    expect(canRun(settings(), noCreds).ok).toBe(false);
  });
  test("dP knows the window of every model the page offers", () => {
    expect(CLAUDE_MODELS.map((m) => m.id)).toContain(DEFAULT_MODEL["claude-code"]);
    for (const m of CLAUDE_MODELS) expect(knownWindow("claude-code", m.id), m.id).not.toBeNull();
  });
});

describe("a run", () => {
  test("is refused before the program starts when nobody chose it here", async () => {
    await expect(directBackend(settings(), noCreds, { root }).run(question())).rejects.toMatchObject({ kind: "off", message: CLAUDE_NOT_ACCEPTED });
    acceptClaude(root);
    await expect(directBackend(settings(), noCreds).run(question())).rejects.toMatchObject({ kind: "off" });
    await expect(directBackend({ ...settings(), enabled: false }, noCreds, { root }).run(question())).rejects.toMatchObject({ kind: "off" });
    expect(claude.calls()).toEqual([]);
  });

  test("starts it with no tool, no MCP server, none of the person's own additions and no way to a file", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "a-key-of-an-api");
    vi.stubEnv("ANTHROPIC_AUTH_TOKEN", "a-token");
    vi.stubEnv("DP_SECRET_KEY", "the-key-of-dp");
    claude.will({ form: { a: "yes" } });
    await run({ schema: FORM });
    const [call] = claude.questions();
    const { argv, env } = call!;
    const after = (flag: string) => argv[argv.indexOf(flag) + 1];
    expect(argv).toContain("--safe-mode");
    expect(argv).toContain("--strict-mcp-config");
    expect(argv).toContain("--no-session-persistence");
    expect(argv).toContain("--disable-slash-commands");
    expect(after("--tools")).toBe("");
    expect(JSON.parse(after("--mcp-config")!)).toEqual({ mcpServers: {} });
    // The two locks on files: each is enough alone.
    expect(JSON.parse(after("--settings")!).permissions.deny).toEqual(expect.arrayContaining(["Read", "Read(//**)", "Read(~/**)"]));
    expect(env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe("1");
    expect(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
    expect(argv.join(" ")).not.toMatch(/dangerous|bypass|--add-dir|--allowed|--resume|--continue/i);
    // Never a key: it would be used in place of the plan.
    expect(Object.keys(env).filter((k) => /KEY|TOKEN|SECRET/.test(k) && k !== "CLAUDE_CODE_MAX_OUTPUT_TOKENS")).toEqual([]);
    expect(JSON.stringify(env)).not.toMatch(/a-key-of-an-api|a-token|the-key-of-dp/);
  });

  test("gives the prompt on standard input, in an empty folder of its own that is gone afterwards", async () => {
    await run();
    const [call] = claude.questions();
    expect(call!.stdin).toBe("The question about @/etc/hosts and $(id).");
    expect(call!.argv.join("\n")).not.toContain("The question");
    expect(call!.argv[call!.argv.indexOf("--system-prompt") + 1]).toBe("The fixed text.");
    expect(call!.argv[call!.argv.indexOf("--model") + 1]).toBe("claude-sonnet-5-6");
    expect(call!.beside).toEqual([]);
    expect(call!.cwd).not.toContain(root);
    expect(fs.existsSync(call!.cwd)).toBe(false);
  });

  test("leaves room for what the model thinks, within what the model can write", async () => {
    await run();
    await run({ maxOutputTokens: 127_000 });
    await run({}, settings({ maxOutputTokens: 1000 }));
    expect(claude.questions().map((c) => c.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS)).toEqual(["18000", "128000", "1000"]);
  });

  test("reads an answer with a form, one without, and the tokens of both", async () => {
    claude.will({ form: { a: "yes" } });
    expect(await run({ schema: FORM })).toEqual({ text: '{"a":"yes"}', usage: { inputTokens: 894, outputTokens: 83 }, model: "claude-sonnet-5-6" });
    // A long answer comes in pieces, and only the last one stands in the line that ends the run.
    claude.will({ text: ["The first half, ", "and the second."] });
    expect((await run()).text).toBe("The first half, and the second.");
  });

  test("passes the kind of an error on in dP's words, never the account's address", async () => {
    const said = async (plan: Parameters<typeof claude.will>[0], req: Partial<BmoRequest> = {}, s?: BmoSettings) => {
      claude.will(plan);
      return run(req, s).then(
        () => "an answer",
        (e: { kind: string; message: string }) => `${e.kind}: ${e.message}`,
      );
    };
    expect(await said({ error: { kind: "authentication_failed", said: "Not logged in · Please run /login" } })).toBe(`backend: ${CLAUDE_SIGNED_OUT}`);
    expect(await said({ error: { status: 401, said: "Invalid token" } })).toBe(`backend: ${CLAUDE_SIGNED_OUT}`);
    expect(await said({ error: { kind: "model_not_found", status: 404, said: "There's an issue with the selected model" } })).toContain("does not have the model claude-sonnet-5-6");
    vi.stubEnv("TZ", "UTC");
    expect(await said({ resetsAt: 1798992000, error: { kind: "rate_limit", status: 429, said: "You've hit your weekly limit" } })).toMatch(
      /^backend: The limit of your Claude plan is reached\. It opens again on [A-Z][a-z]+day, January \d+/,
    );
    expect(await said({ error: { kind: "rate_limit", said: "limit" } })).toBe("backend: The limit of your Claude plan is reached.");
    expect(await said({ error: { said: "Prompt is too long" } })).toMatch(/^too-large: /);
    expect(await said({ error: { kind: "server_error", status: 529, said: `Overloaded ${"x".repeat(900)}` } })).toBe(
      "backend: Anthropic's servers gave no answer just now. Try again in a few minutes.",
    );
    expect(await said({ error: { said: "Unable to connect to API (ENOTFOUND)" } })).toContain("could not reach Anthropic");
    expect(await said({ error: { kind: "billing_error", said: "Credit balance is too low" } })).toContain("a problem with its payment");
    expect(await said({ error: { said: "Claude's response exceeded the 1000 output token maximum." } })).toMatch(/^invalid-output: The answer was cut off/);
    expect(await said({ noTurn: true })).toBe("invalid-output: Claude Code sent no text.");
    expect(await said({}, { schema: FORM })).toMatch(/^invalid-output: .* form dP asked for/);
    expect(await said({ refuses: "error: unknown option '--safe-mode'" })).toContain("too old for dP");
    expect(await said({ refuses: "Error: something else" })).toBe("backend: Claude Code ended without an answer.");
    expect(await said({ hangs: true }, {}, settings({ timeoutSeconds: 1 }))).toBe("backend: Claude Code gave no answer in 1 seconds.");
  });

  test("keeps the program's own words about an unknown error for the terminal: they can name the account", async () => {
    claude.will({ error: { said: "The organisation An Organisation of someone@example.org has no access." } });
    const e = (await run().catch((x: unknown) => x)) as { message: string; programSaid?: string };
    expect(e.message).toBe("Claude Code gave no answer. Run claude in a terminal to see why.");
    expect(e.programSaid).toContain("An Organisation");
  });

  test("asks its test question before the first prompt of each version, and sends no prompt when that fails", async () => {
    acceptClaude(root); // as the settings page and the commands do: nothing was asked
    const ask = () => directBackend(settings(), noCreds, { root }).run(question());
    claude.will({ readsFiles: true });
    for (let i = 0; i < 2; i++) await expect(ask()).rejects.toMatchObject({ kind: "off", message: expect.stringContaining("adds files to a prompt") });
    expect(claude.questions().every((q) => /@\/\S+word\.txt /.test(q.stdin))).toBe(true);
    claude.will({ text: ["An answer."] });
    expect((await ask()).text).toBe("An answer.");
    expect((await ask()).text).toBe("An answer.");
    expect(claude.questions()).toHaveLength(2 + 1 + 2); // refused twice, asked once more, then only the prompts
    claude.will({ text: ["An answer."], version: "2.2.0" });
    await ask();
    await ask();
    expect(claude.questions()).toHaveLength(5 + 1 + 2);
  });

  test("sends nothing when BMO was switched off, or another way was chosen, while it asked its test question", async () => {
    const saves: (() => void)[] = [() => writeSettings(root, { ...settings(), enabled: false }), () => writeSettings(root, { ...settings(), backend: "handoff" }), () => forgetClaude(root)];
    for (const save of saves) {
      writeSettings(root, settings());
      acceptClaude(root, { program: claude.program, version: null });
      claude.will({ slow: 400 });
      const asked = claude.questions().length;
      const run = directBackend(settings(), noCreds, { root }).run(question());
      const ended = expect(run).rejects.toMatchObject({ kind: "off", message: expect.stringContaining("nothing was sent") });
      await vi.waitFor(() => expect(claude.questions()).toHaveLength(asked + 1), 5000);
      save();
      await ended;
      expect(claude.questions()).toHaveLength(asked + 1);
    }
  });

  test("has one time limit for the test question and the prompt together", async () => {
    acceptClaude(root);
    claude.will({ slow: 2500 });
    // Each of the two fits into it, both together do not.
    await expect(directBackend(settings({ timeoutSeconds: 4 }), noCreds, { root }).run(question())).rejects.toMatchObject({ message: "Claude Code gave no answer in 4 seconds." });
    expect(claude.questions()).toHaveLength(2);
  });

  test("an unknown error at the test question reaches a terminal too, and no answer of the server", async () => {
    acceptClaude(root);
    claude.will({ error: { said: "The organisation An Organisation has no access." } });
    await expect(directBackend(settings(), noCreds, { root }).run(question())).rejects.toMatchObject({ programSaid: expect.stringContaining("An Organisation") });
    expect(JSON.stringify(await testChosenClaude(root, claude.program, "claude-haiku-5-5"))).not.toContain("An Organisation");
  });

  test("a record that cannot be written does not stop a run", async () => {
    acceptClaude(root);
    claude.will({ text: ["An answer."] });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const locked = vi.spyOn(fs, "chmodSync").mockImplementation(() => {
      throw new Error("EROFS: read-only file system");
    });
    try {
      expect((await directBackend(settings(), noCreds, { root }).run(question())).text).toBe("An answer.");
      expect(quiet).toHaveBeenCalledWith(expect.stringContaining("could not note"));
    } finally {
      locked.mockRestore();
      quiet.mockRestore();
    }
  });

  test("a Test that fails takes back what was known of the version; one that got no answer does not", async () => {
    acceptClaude(root, { program: claude.program, version: "2.1.358" });
    claude.will({ error: { kind: "server_error", said: "x" } });
    expect((await testChosenClaude(root, claude.program, "claude-haiku-5-5")).result).toBe("unreachable");
    expect(isClaudeTested(root, claude.program, "2.1.358")).toBe(true);
    claude.will({ readsFiles: true });
    expect((await testChosenClaude(root, claude.program, "claude-haiku-5-5")).result).toBe("refused");
    expect(isClaudeTested(root, claude.program, "2.1.358")).toBe(false);
    expect(isClaudeAccepted(root, claude.program)).toBe(true);
    claude.will({});
    expect((await testChosenClaude(root, claude.program, "claude-haiku-5-5")).result).toBe("works");
    expect(isClaudeTested(root, claude.program, "2.1.358")).toBe(true);
    expect(isClaudeTested(root, claude.program, null)).toBe(false);
  });

  test("does not use an answer of a program that started with tools or an MCP server", async () => {
    claude.will({ tools: ["Read"], text: ["An answer."] });
    await expect(run()).rejects.toMatchObject({ kind: "refused" });
    claude.will({ servers: [{ name: "mail" }], text: ["An answer."] });
    await expect(run()).rejects.toMatchObject({ kind: "refused" });
    claude.will({ tools: ["StructuredOutput"], text: ["An answer."] });
    expect((await run()).text).toBe("An answer.");
  });

  test("ends when the person cancels it", async () => {
    claude.will({ hangs: true });
    const stop = new AbortController();
    const waiting = run({ signal: stop.signal });
    setTimeout(() => stop.abort(), 100);
    await expect(waiting).rejects.toMatchObject({ kind: "backend", message: "The run was cancelled." });
  });
});

test("the form of an answer has none of what the program refuses, and keeps every other rule", () => {
  const all = JSON.stringify(claudeForm(IMPORT_SCHEMA));
  expect(JSON.stringify(IMPORT_SCHEMA)).toContain("prefixItems");
  expect(all).not.toMatch(/prefixItems|\$schema|\$id/);
  expect(claudeForm({ type: "array", prefixItems: [{ type: "integer" }, { type: "integer" }], items: false, minItems: 2, maxItems: 2 })).toEqual({
    type: "array",
    items: { type: "integer" },
    minItems: 2,
    maxItems: 2,
  });
  expect(claudeForm(FORM)).toEqual({ type: "object", properties: { a: { type: "string", minLength: 1 } }, required: ["a"], additionalProperties: false });
});

describe("the look", () => {
  test("says what is there, asks no model and passes no address on", async () => {
    const look = await lookAtClaude(root);
    expect(look).toEqual({ ready: true, program: claude.program, version: "2.1.358", plan: "Claude Max", reason: "Signed in with the Claude Max plan." });
    expect(SIGNED_IN).toContain("someone@example.org");
    expect(JSON.stringify(look)).not.toMatch(/someone|Organisation/);
    expect(claude.questions()).toEqual([]);
  });
  test("says why it cannot be used", async () => {
    claude.will({ status: SIGNED_OUT });
    expect(await lookAtClaude(root)).toMatchObject({ ready: false, reason: CLAUDE_SIGNED_OUT });
    claude.will({ status: null });
    expect(await lookAtClaude(root)).toMatchObject({ ready: false, reason: expect.stringContaining("claude update") });
    claude.will({ status: JSON.stringify({ loggedIn: true, authMethod: "console", subscriptionType: "<b>new</b>" }) });
    expect(await lookAtClaude(root)).toMatchObject({ ready: true, plan: null, reason: expect.stringContaining("may be billed") });
    vi.stubEnv("DP_CLAUDE", "/no/such/claude");
    expect(await lookAtClaude(root)).toEqual({ ready: false, program: null, version: null, plan: null, reason: CLAUDE_NOT_FOUND });
  });
});

describe("the test question", () => {
  test("works when the program answers and knows nothing of the file that the question names", async () => {
    expect(await testClaude(claude.program, "claude-haiku-5-5")).toEqual({ result: "works", reason: "Claude Code answered with claude-haiku-5-5." });
    const named = /@(\/\S+) /.exec(claude.questions()[0]!.stdin)![1]!;
    expect(fs.existsSync(named)).toBe(false); // dP's own file, gone again
  });
  test("refuses a program that puts the file into the prompt", async () => {
    claude.will({ readsFiles: true });
    expect(await testClaude(claude.program, "claude-haiku-5-5")).toMatchObject({ result: "refused", reason: expect.stringContaining("adds files to a prompt") });
  });
  test("says why there is no answer", async () => {
    claude.will({ error: { kind: "authentication_failed", said: "Not logged in" } });
    expect(await testClaude(claude.program, "claude-haiku-5-5")).toEqual({ result: "unreachable", reason: CLAUDE_SIGNED_OUT });
  });
});

test("the command backend keeps the files that a prompt names out of Claude Code too", async () => {
  await runCommand({ argv: [claude.program, "-p"], cwd: root, stdin: "x", timeoutMs: 10_000 });
  expect(claude.questions()[0]!.env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe("1");
});

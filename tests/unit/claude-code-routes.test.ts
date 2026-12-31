/** Claude Code as BMO's way to an LLM (COD-20), on the server and in the commands: connecting it, who may, on which computer it counts, and a run. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CLAUDE_NOT_ACCEPTED, CLAUDE_NOT_FOUND, isClaudeAccepted } from "../../src/assistant/claudeAccept.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { readSettings, writeSettings } from "../../src/assistant/settings.js";
import type { AppOptions } from "../../src/server/app.js";
import { ROUTE_RULES } from "../../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { CLAUDE_ADDS, CLAUDE_GOES, CLAUDE_ONE_PERSON, CLAUDE_SIGNED_OUT } from "../../src/shared/claudeWords.js";
import { SIGNED_OUT, standInClaude } from "./claudeFixture.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, type TestUser } from "./helpers.js";

const CHOSEN = { enabled: true, backend: "direct", provider: "claude-code" };
const file = (dir: string) => path.join(dir, ".dp", "bmo.json");
const saved = (dir: string) => (fs.existsSync(file(dir)) ? fs.readFileSync(file(dir), "utf-8") : null);
/** As `dp serve` is started on this computer. */
const here = (dir: string, opts: AppOptions & { users?: TestUser[] } = {}) => client(dir, { localAdmin: true, ...opts });

let claude: ReturnType<typeof standInClaude>;
beforeEach(() => {
  claude = standInClaude(path.join(tmpDir(), "bin"));
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  vi.stubEnv("DP_CLAUDE", claude.program);
});
afterEach(() => vi.unstubAllEnvs());

describe("connecting in one step", () => {
  test("a look says what is there and changes nothing", async () => {
    const dir = demoDir();
    const r = await ok(here(dir).post("/api/bmo/claude", {}));
    expect(r).toEqual({ ready: true, program: claude.program, version: "2.1.358", plan: "Claude Max", reason: "Signed in with the Claude Max plan." });
    expect(saved(dir)).toBeNull();
    expect(claude.questions()).toEqual([]);
  });

  test("asks one tiny question with the model that BMO will use, then saves the settings and counts here", async () => {
    const dir = demoDir();
    const r = await ok(here(dir).post("/api/bmo/claude", { connect: true }));
    expect(r.connected).toMatchObject({ route: "direct", routeReady: { ok: true }, provider: "claude-code", model: "claude-sonnet-5-6", claudeAcceptance: { accepted: true } });
    expect(claude.questions()).toHaveLength(1);
    expect(claude.questions()[0]!.argv).toContain("claude-sonnet-5-6");
    expect(readSettings(dir)).toMatchObject(CHOSEN);
    expect(isClaudeAccepted(dir, claude.program)).toBe(true);
  });

  test("changes nothing when it does not work, and says why", async () => {
    const dir = demoDir();
    const c = here(dir);
    claude.will({ status: SIGNED_OUT });
    expect(await ok(c.post("/api/bmo/claude", { connect: true }))).toMatchObject({ ready: false, reason: CLAUDE_SIGNED_OUT });
    expect(claude.questions()).toEqual([]);
    claude.will({ error: { kind: "rate_limit", said: "limit" } });
    expect(await ok(c.post("/api/bmo/claude", { connect: true }))).toMatchObject({ ready: false, reason: "The limit of your Claude plan is reached." });
    claude.will({ readsFiles: true });
    expect(await ok(c.post("/api/bmo/claude", { connect: true }))).toMatchObject({ ready: false, reason: expect.stringContaining("adds files to a prompt") });
    vi.stubEnv("DP_CLAUDE", "/no/such/claude");
    expect(await ok(c.post("/api/bmo/claude", { connect: true }))).toMatchObject({ ready: false, program: null, reason: CLAUDE_NOT_FOUND });
    expect(saved(dir)).toBeNull();
    expect((await ok(c.get("/api/bmo"))).route).toBe("handoff");
  });

  test("saves nothing when the settings changed while it asked: somebody may have switched BMO off", async () => {
    const dir = demoDir();
    claude.will({ slow: 700 });
    const connecting = here(dir).post("/api/bmo/claude", { connect: true });
    await vi.waitFor(() => expect(claude.questions()).toHaveLength(1), 5000);
    writeSettings(dir, { enabled: false, backend: "handoff" });
    const r = await connecting;
    expect([r.status, r.json().detail]).toEqual([409, expect.stringContaining("changed while dP asked")]);
    expect(readSettings(dir)).toMatchObject({ enabled: false, backend: "handoff" });
    expect(isClaudeAccepted(dir, claude.program)).toBe(false);
  });

  test("two presses at once connect it once, and both say so", async () => {
    const dir = demoDir();
    claude.will({ slow: 500 });
    const c = here(dir);
    const both = await Promise.all([ok(c.post("/api/bmo/claude", { connect: true })), ok(c.post("/api/bmo/claude", { connect: true }))]);
    for (const r of both) expect(r.connected).toMatchObject({ route: "direct", routeReady: { ok: true } });
  });

  test("saves nothing when another claude program is found than the one it asked", async () => {
    const dir = demoDir();
    const other = standInClaude(path.join(tmpDir(), "bin"));
    claude.will({ slow: 700 });
    const connecting = here(dir).post("/api/bmo/claude", { connect: true });
    await vi.waitFor(() => expect(claude.questions()).toHaveLength(1), 5000);
    vi.stubEnv("DP_CLAUDE", other.program);
    const r = await connecting;
    expect([r.status, r.text]).toEqual([422, expect.stringContaining("another claude program now")]);
    expect([saved(dir), isClaudeAccepted(dir, other.program), other.calls()]).toEqual([null, false, []]);
  });

  test("keeps the other settings, and leaves out what belonged to another provider", async () => {
    const dir = demoDir();
    writeSettings(dir, { enabled: true, backend: "direct", provider: "openai-compatible", model: "my-model", endpoint: "http://127.0.0.1:1/v1", passBudgetTokens: 7000, timeoutSeconds: 90 });
    await ok(here(dir).post("/api/bmo/claude", { connect: true }));
    const s = readSettings(dir);
    expect(s).toMatchObject({ ...CHOSEN, passBudgetTokens: 7000, timeoutSeconds: 90 });
    expect([s.model, s.endpoint]).toEqual([undefined, undefined]);
    writeSettings(dir, { ...CHOSEN, model: "claude-opus-5-6" });
    await ok(here(dir).post("/api/bmo/claude", { connect: true }));
    expect(readSettings(dir).model).toBe("claude-opus-5-6");
  });

  test("takes no program, no path and no other field", async () => {
    const c = here(demoDir());
    for (const b of [{ program: "/bin/sh" }, { connect: false }, { connect: "yes" }, { connect: true, model: "x" }]) expect((await c.post("/api/bmo/claude", b)).status).toBe(422);
    expect(claude.calls()).toEqual([]);
  });

  test("needs bmo.settings, and a server that may write", async () => {
    expect(ROUTE_RULES["POST /api/bmo/claude"]).toBe("bmo.settings");
    const dir = demoDir();
    const engineer = await here(dir, { users: ROLE_USERS }).as("engineer");
    expect((await engineer.post("/api/bmo/claude", { connect: true })).status).toBe(403);
    expect((await here(demoDir(), { readOnly: true }).post("/api/bmo/claude", { connect: true })).status).toBe(403);
    expect(claude.calls()).toEqual([]);
  });
});

describe("one person's sign-in is for one person", () => {
  test("a server that other computers reach, and one with a second account, neither look nor save nor run", async () => {
    const open = demoDir();
    const two = demoDir();
    const shared: [string, Client][] = [
      [open, client(open)],
      [two, await here(two, { users: ROLE_USERS }).as("architect")],
    ];
    for (const [dir, c] of shared) {
      expect(await ok(c.post("/api/bmo/claude", { connect: true }))).toEqual({ ready: false, program: null, version: null, plan: null, reason: CLAUDE_ONE_PERSON });
      const put = await c.put("/api/bmo/settings", CHOSEN);
      expect([put.status, put.json().detail]).toEqual([403, CLAUDE_ONE_PERSON]);
      expect(saved(dir)).toBeNull();
    }
    expect(claude.calls()).toEqual([]);
  });

  test("nor does one that a proxy hands requests to: whoever asks may sit at another computer", async () => {
    const dir = demoDir();
    const local = here(dir).from("127.0.0.1");
    for (const c of [local.header("X-Forwarded-For", "203.0.113.9"), here(dir).from("203.0.113.9")]) {
      expect((await ok(c.post("/api/bmo/claude", {}))).reason).toBe(CLAUDE_ONE_PERSON);
      expect((await c.put("/api/bmo/settings", CHOSEN)).status).toBe(403);
    }
    expect([saved(dir), claude.calls()]).toEqual([null, []]);
    await ok(local.post("/api/bmo/claude", { connect: true }));
    const asked = claude.calls().length;
    const outside = local.header("X-Forwarded-For", "203.0.113.9");
    expect((await ok(outside.get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: CLAUDE_ONE_PERSON });
    expect((await outside.post("/api/bmo/preview", { task: "explain", element: "database", lens: "Architect" })).status).toBe(403);
    expect((await ok(outside.post("/api/bmo/test", { route: "direct" }))).result).toBe("refused");
    expect(claude.calls()).toHaveLength(asked);
    expect((await ok(local.get("/api/bmo"))).routeReady).toEqual({ ok: true });
  });

  test("where it is closed, switching BMO off works, and nothing done there is a yes to the program", async () => {
    const dir = demoDir();
    writeSettings(dir, CHOSEN);
    const open = client(dir);
    const st = await ok(open.get("/api/bmo"));
    const accept = await open.post("/api/bmo/command/accept", { hash: st.claudeAcceptance.hash });
    expect([accept.status, accept.json().detail]).toEqual([403, CLAUDE_ONE_PERSON]);
    expect((await ok(open.put("/api/bmo/settings", { ...CHOSEN, enabled: false }))).enabled).toBe(false);
    const other = demoDir();
    await ok(client(other).put("/api/bmo/settings", { ...CHOSEN, enabled: false }));
    expect([isClaudeAccepted(dir, claude.program), isClaudeAccepted(other, claude.program)]).toEqual([false, false]);
  });

  test("one account of their own is no reason", async () => {
    const dir = demoDir();
    const me = await here(dir, { users: [{ name: "me", role: "architect" }] }).as("me");
    expect((await ok(me.post("/api/bmo/claude", { connect: true }))).connected).toMatchObject({ route: "direct" });
  });

  test("a second account closes what was connected before, for a preview and a run too", async () => {
    const dir = demoDir();
    await ok(here(dir).post("/api/bmo/claude", { connect: true }));
    const asked = claude.calls().length;
    const c = await here(dir, { users: ROLE_USERS }).as("architect");
    expect((await ok(c.get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: CLAUDE_ONE_PERSON });
    const p = await c.post("/api/bmo/preview", { task: "explain", element: "database", lens: "Architect" });
    expect(p.status).not.toBe(200);
    expect((await c.post("/api/bmo/run", { task: "explain", element: "database", lens: "Architect", hash: "0".repeat(64) })).status).not.toBe(200);
    expect((await ok(c.post("/api/bmo/test", { route: "direct" }))).result).toBe("refused");
    expect(claude.calls()).toHaveLength(asked);
  });
});

describe("the settings page", () => {
  test("choosing it is the OK, and it needs the program", async () => {
    const dir = demoDir();
    const c = here(dir);
    expect((await ok(c.put("/api/bmo/settings", CHOSEN))).routeReady).toEqual({ ok: true });
    vi.stubEnv("DP_CLAUDE", "/no/such/claude");
    const other = demoDir();
    const r = await here(other).put("/api/bmo/settings", CHOSEN);
    expect([r.status, r.text]).toEqual([422, expect.stringContaining("did not find the claude program")]);
    expect(saved(other)).toBeNull();
  });

  test("settings that came with a folder do not count until somebody says so here", async () => {
    const dir = demoDir();
    writeSettings(dir, CHOSEN);
    const c = here(dir);
    const st = await ok(c.get("/api/bmo"));
    expect(st).toMatchObject({ route: "none", routeReady: { ok: false, reason: CLAUDE_NOT_ACCEPTED }, claudeAcceptance: { accepted: false } });
    // Another change of the settings is no yes to the program.
    const after = await ok(c.put("/api/bmo/settings", { ...st.settings, passBudgetTokens: 5000 }));
    expect(after.claudeAcceptance.accepted).toBe(false);
    expect((await ok(c.post("/api/bmo/test", { route: "direct" }))).result).toBe("refused");
    // Another way is tried with its own Test: Claude Code is asked only where it is the one that is chosen.
    const handoff = demoDir();
    writeSettings(handoff, { ...CHOSEN, backend: "handoff" });
    expect(await ok(here(handoff).post("/api/bmo/test", { route: "direct" }))).toMatchObject({ result: "refused", reason: expect.stringContaining("is not chosen in the BMO settings") });
    expect(claude.calls()).toEqual([]);
    expect((await c.post("/api/bmo/command/accept", { hash: "0".repeat(64) })).status).toBe(409);
    expect((await ok(c.post("/api/bmo/command/accept", { hash: after.claudeAcceptance.hash }))).routeReady).toEqual({ ok: true });
  });

  test("a hub has one choice for its projects", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const { app } = createHubApp(hub, { localAdmin: true });
    const top = new Client("", {}, app);
    const project = new Client("", {}, app, { "X-DP-Project": "payments" });
    expect((await ok(project.get("/api/bmo"))).route).toBe("handoff");
    expect((await ok(top.post("/api/bmo/claude", { connect: true }))).connected.route).toBe("direct");
    expect(isClaudeAccepted(hub, claude.program)).toBe(true);
    expect(await ok(project.get("/api/bmo"))).toMatchObject({ route: "direct", provider: "claude-code" });
    const closed = new Client("", {}, createHubApp(hub, {}).app);
    expect((await ok(closed.get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: CLAUDE_ONE_PERSON });
  });
});

describe("a run", () => {
  test("sends exactly what the preview shows, says where it goes, and keeps a record without the prompt", async () => {
    const dir = demoDir();
    const c = here(dir);
    await ok(c.post("/api/bmo/claude", { connect: true }));
    claude.will({ form: JSON.parse(citedAnswer([{ text: "It keeps the accounts." }])), text: [citedAnswer([{ text: "It keeps the accounts." }])] });
    const body = { task: "explain", element: "database", lens: "Architect" };
    const p = await ok(c.post("/api/bmo/preview", body));
    expect(p).toMatchObject({ destination: { provider: "claude-code", model: "claude-sonnet-5-6", host: null }, estCost: null });
    const r = await ok(c.post("/api/bmo/run", { ...body, hash: p.hash }));
    expect(JSON.stringify(r)).toContain("It keeps the accounts.");
    const call = claude.questions().at(-1)!;
    expect(call.stdin).toBe(p.user);
    expect(call.argv[call.argv.indexOf("--system-prompt") + 1]).toBe(p.system);
    const runs = path.join(dir, ".dp", "bmo", "runs");
    const log = fs
      .readdirSync(runs)
      .map((f) => fs.readFileSync(path.join(runs, f), "utf-8"))
      .join("\n");
    expect(log).toContain("claude-code");
    expect(log).not.toContain("someone@example.org");
  });
  test("connecting asked the test question already, so the first run sends the prompt alone; an update of the program is asked again", async () => {
    const c = here(demoDir());
    await ok(c.post("/api/bmo/claude", { connect: true }));
    const answer = citedAnswer([{ text: "It keeps the accounts." }]);
    claude.will({ form: JSON.parse(answer), text: [answer] });
    const body = { task: "explain", element: "database", lens: "Architect" };
    const run = async () => ok(c.post("/api/bmo/run", { ...body, hash: (await ok(c.post("/api/bmo/preview", body))).hash }));
    await run();
    expect(claude.questions()).toHaveLength(2);
    claude.will({ version: "2.2.0", readsFiles: true });
    const r = await c.post("/api/bmo/run", { ...body, hash: (await ok(c.post("/api/bmo/preview", body))).hash });
    expect(r.status).not.toBe(200);
    expect(r.text).toContain("adds files to a prompt");
    expect(claude.questions()).toHaveLength(3);
    expect(claude.questions().at(-1)!.stdin).not.toContain("database");
  });
  test("a preview that was not the one shown is refused before the program starts", async () => {
    const c = here(demoDir());
    await ok(c.post("/api/bmo/claude", { connect: true }));
    const n = claude.calls().length;
    expect((await c.post("/api/bmo/run", { task: "explain", element: "database", lens: "Architect", hash: "0".repeat(64) })).status).toBe(409);
    expect(claude.calls()).toHaveLength(n);
  });
});

describe("the commands", () => {
  const dp = (...args: string[]) =>
    new Promise<{ status: number | null; out: string; err: string }>((resolve) => {
      const child = spawn(path.resolve("node_modules/.bin/tsx"), ["src/cli.ts", ...args], { env: { ...process.env } });
      const got = { out: "", err: "" };
      child.stdout.on("data", (d) => (got.out += d));
      child.stderr.on("data", (d) => (got.err += d));
      child.on("close", (status) => resolve({ status, ...got }));
    });

  test("dp bmo set --provider claude-code connects it, status says so, and run shows first and sends on a yes", async () => {
    const dir = demoDir();
    writeSettings(dir, { enabled: true, backend: "handoff", provider: "ollama", model: "gemma3:1b" });
    const set = await dp("bmo", "set", dir, "--provider", "claude-code");
    expect(set.err).toBe("");
    expect(set.status).toBe(0);
    expect(set.out).toContain("Signed in with the Claude Max plan.");
    expect(readSettings(dir)).toMatchObject(CHOSEN);
    expect(readSettings(dir).model).toBeUndefined();
    const status = await dp("bmo", "status", dir);
    expect(status.out).toContain(claude.program);
    claude.will({ text: [citedAnswer([{ text: "It keeps the accounts." }])], form: JSON.parse(citedAnswer([{ text: "It keeps the accounts." }])) });
    const shown = await dp("bmo", "run", "explain", dir, "--element", "database");
    expect(shown.out + shown.err).toContain(CLAUDE_GOES.slice(0, 40));
    expect(shown.out + shown.err).toContain(CLAUDE_ADDS.slice(0, 40));
    expect(claude.questions()).toEqual([]);
    const run = await dp("bmo", "run", "explain", dir, "--element", "database", "--yes-send");
    expect([run.status, run.err]).toEqual([0, expect.any(String)]);
    expect(run.out).toContain("It keeps the accounts.");
    // Nothing was asked yet on this computer, so dP's own small question came first; the prompt is the second.
    expect(claude.questions()).toHaveLength(2);
    expect(claude.questions()[0]!.stdin).not.toContain("database");
  }, 60_000);

  test("dp bmo set --backend direct is no yes to a provider that came with the folder", async () => {
    const dir = demoDir();
    writeSettings(dir, { enabled: true, backend: "handoff", provider: "claude-code" });
    expect((await dp("bmo", "set", dir, "--backend", "direct")).status).toBe(0);
    expect(isClaudeAccepted(dir, claude.program)).toBe(false);
  }, 30_000);

  test("dp bmo set without the program changes nothing", async () => {
    vi.stubEnv("DP_CLAUDE", "/no/such/claude");
    const dir = demoDir();
    const r = await dp("bmo", "set", dir, "--provider", "claude-code");
    expect(r.status).toBe(1);
    expect(r.out + r.err).toContain(CLAUDE_NOT_FOUND);
    expect(saved(dir)).toBeNull();
    writeSettings(dir, CHOSEN);
    const before = saved(dir);
    expect((await dp("bmo", "set", dir, "--provider", "claude-code")).status).toBe(1);
    expect(saved(dir)).toBe(before);
  }, 30_000);
});

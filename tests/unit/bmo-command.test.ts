/** Wave 25b: the command backend runs the person's own agent program from the configured argv only (no shell, cleaned environment, capped output, timeout), after the preview's hash. */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptCommand, NOT_ACCEPTED } from "../../src/assistant/commandAccept.js";
import { cleanEnv, COMMAND_ENV_KEYS, runCommand, SECRET_NAME, type SpawnFn } from "../../src/assistant/commandBackend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { parseSettings, readSettings, routeFor, writeSettings, type Credentials } from "../../src/assistant/settings.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, tmpDir, writeAcceptedSettings } from "./helpers.js";

const NODE = process.execPath;
const EXPLAIN = { task: "explain", diagram: "containers-internet-banking-system", lens: "architect" };
const STATEMENT = "The API Application serves the banking data.";
const GOOD = citedAnswer([{ text: STATEMENT, cites: [{ kind: "model", ref: "api-application" }] }]);
const SECRET = "sk-ant-api03-PLANTEDCOMMANDKEY0123456789abcdef";
const DP_KEY = "planted-dp-secret-key-0123456789";
const noCreds: Credentials = { list: () => ({ credentials: [] }) as never, get: () => null as never };

/** A fake agent program: node -e <one line of JS> [extra arguments]. */
const fake = (js: string, ...extra: string[]) => [NODE, "-e", js, ...extra];
/** A fake that records its environment, arguments, folder and standard input in `out`, then prints `answer`. */
const recorder = (out: string, answer: string, ...extra: string[]) =>
  fake(
    `const fs=require("fs");let i="";process.stdin.on("data",d=>i+=d);process.stdin.on("end",()=>{fs.writeFileSync(${JSON.stringify(out)},JSON.stringify({env:process.env,argv:process.argv.slice(1),cwd:process.cwd(),stdin:i}));process.stdout.write(${JSON.stringify(answer)});});`,
    ...extra,
  );
/** A fake that writes its pid to `pidFile` and then never ends on its own. */
const sleeper = (pidFile: string) => fake(`require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000);`);
/** A fake that writes its pid and then prints without end. */
const flooder = (pidFile: string) => fake(`require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));const b=Buffer.alloc(65536,97);(function w(){process.stdout.write(b,w);})();`);

const commandSettings = (argv: string[], extra: Record<string, unknown> = {}) => ({ enabled: true, backend: "command", command: { argv }, ...extra });
const bmoDir = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitGone = async (pid: number) => {
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
};

/** A spawn that is watched: counts its calls and starts nothing. */
function watchedSpawn() {
  const fn = vi.fn<SpawnFn>(() => {
    throw new Error("spawn must not be called");
  });
  return fn;
}

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = { DP_SECRET_KEY: process.env.DP_SECRET_KEY, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
  process.env.DP_SECRET_KEY = DP_KEY;
  process.env.ANTHROPIC_API_KEY = SECRET;
  process.env.GITHUB_TOKEN = "ghp_PLANTEDTOKEN0123456789abcdefghij";
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("the command setting", () => {
  it("is strict: 1 to 32 one-line arguments, a program name or a plain absolute path, a timeout of 5 to 1800 s", () => {
    const okArgv = (argv: unknown, t?: unknown) => parseSettings({ backend: "command", command: { argv, ...(t !== undefined ? { timeoutSeconds: t } : {}) } });
    expect(okArgv(["my-agent", "--print"]).settings?.command).toEqual({ argv: ["my-agent", "--print"] });
    expect(okArgv(["/usr/local/bin/my-agent"], 60).settings?.command).toEqual({ argv: ["/usr/local/bin/my-agent"], timeoutSeconds: 60 });
    for (const bad of [[], ["./agent"], ["bin/agent"], [".."], ["/usr/../bin/sh"], ["/usr//bin/x"], ["/usr/bin/"], ["agent", ""], ["agent", "a\nb"], ["agent", "a\0b"], ["agent", 3], "agent"]) {
      expect(okArgv(bad).settings, JSON.stringify(bad)).toBeUndefined();
    }
    expect(okArgv(Array.from({ length: 33 }, () => "x")).settings).toBeUndefined();
    expect(okArgv(["x".repeat(4097)]).settings).toBeUndefined();
    expect(okArgv(["agent"], 4).settings).toBeUndefined();
    expect(okArgv(["agent"], 1801).settings).toBeUndefined();
    expect(parseSettings({ backend: "command", command: { argv: ["agent"], shell: true } }).settings).toBeUndefined();
    // The backend needs a command.
    const none = parseSettings({ backend: "command" });
    expect(none.settings).toBeUndefined();
    expect(none.errors[0]!.pointer).toBe("/command");
  });

  it("is additive: an old file without it still reads; the file stays mode 0600; the route is command when set", () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, ".dp"));
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "handoff" }));
    expect(readSettings(dir).command).toBeUndefined();
    writeSettings(dir, commandSettings(["my-agent", "-p"]));
    expect(fs.statSync(path.join(dir, ".dp", "bmo.json")).mode & 0o777).toBe(0o600);
    const s = readSettings(dir);
    expect(s.command).toEqual({ argv: ["my-agent", "-p"] });
    // Written straight to the file (as a cloned folder would bring it), the command is not accepted here: no route.
    expect(routeFor(s, noCreds, dir)).toEqual({ route: "none", ready: { ok: false, reason: NOT_ACCEPTED } });
    acceptCommand(dir, s);
    expect(routeFor(s, noCreds, dir)).toEqual({ route: "command", ready: { ok: true } });
  });
});

describe("the environment", () => {
  it("cleanEnv passes only the allow-list and never a secret-looking name or DP_SECRET_KEY", () => {
    const env = cleanEnv({ PATH: "/bin", HOME: "/home/x", LANG: "C", DP_SECRET_KEY: "k", ANTHROPIC_API_KEY: "a", NODE_OPTIONS: "--require x", FOO: "bar" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/home/x", LANG: "C" });
    for (const k of COMMAND_ENV_KEYS) expect(SECRET_NAME.test(k)).toBe(false);
    for (const k of ["DP_SECRET_KEY", "OPENAI_API_KEY", "GITHUB_TOKEN", "DB_PASSWORD", "AWS_CREDENTIALS"]) expect(SECRET_NAME.test(k)).toBe(true);
  });

  it("the program sees no secret in its environment", async () => {
    const r = await runCommand({ argv: fake("process.stdout.write(JSON.stringify(process.env))"), cwd: tmpDir(), stdin: "", timeoutMs: 10_000 });
    expect(r.ok).toBe(true);
    const env = JSON.parse((r as { stdout: string }).stdout);
    expect(env.DP_SECRET_KEY).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain(SECRET);
    // macOS adds a few of its own (__CF_USER_TEXT_ENCODING); none of them is a secret and none comes from dp's environment.
    for (const k of Object.keys(env)) expect(SECRET_NAME.test(k), k).toBe(false);
  });
});

describe("a run through the server", () => {
  it("previews the command, runs it with the prompt on stdin in the handoff folder, the arguments literally, and shows the checked answer", async () => {
    const dir = demoDir();
    const out = path.join(tmpDir(), "seen.json");
    const argv = recorder(out, GOOD, "; rm -rf x", "$(id)", "*", "two words");
    writeAcceptedSettings(dir, commandSettings(argv));
    const c = client(dir);
    const st = await ok(c.get("/api/bmo"));
    expect(st).toMatchObject({ route: "command", routeReady: { ok: true }, canRun: { ok: true }, backend: "command" });

    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(pv.destination).toEqual({ provider: "command", model: path.basename(NODE), host: null, command: { argv, timeoutSeconds: 180 } });
    // The handoff variant: the program may write result.json next to the prompt.
    expect(pv.system).toContain("architecture/import/handoff/bmo/");

    const res = await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(res.output).toBe("text");
    expect(res.answer.shown.map((s: { text: string }) => s.text)).toEqual([STATEMENT]);

    const seen = JSON.parse(fs.readFileSync(out, "utf-8"));
    // No shell: every argument arrives exactly as configured, and nothing else is added.
    expect(seen.argv).toEqual(["; rm -rf x", "$(id)", "*", "two words"]);
    expect(fs.realpathSync(seen.cwd)).toBe(fs.realpathSync(bmoDir(dir)));
    expect(Object.keys(seen.env).every((k) => !SECRET_NAME.test(k))).toBe(true);
    expect(seen.env.DP_SECRET_KEY).toBeUndefined();
    expect(JSON.stringify(seen.env)).not.toContain(SECRET);
    // Standard input is the handoff prompt.md of exactly the previewed prompt.
    expect(seen.stdin).toBe(fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8"));
    expect(seen.stdin).toContain(pv.user.trimEnd());
    expect(seen.stdin).toContain(pv.system.trimEnd());

    // The run is logged as the command, with no environment.
    const logs = fs.readdirSync(runsDir(path.join(dir, ".dp"))).map((f) => fs.readFileSync(path.join(runsDir(path.join(dir, ".dp")), f), "utf-8"));
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0]!)).toMatchObject({ provider: "command", host: null, outcome: "ok" });
    expect(logs[0]).not.toContain(SECRET);
    expect(logs[0]).not.toContain(DP_KEY);
  });

  it("takes result.json when the program writes one there, and refuses an unreadable answer", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, commandSettings(fake(`require("fs").writeFileSync("result.json",${JSON.stringify(GOOD)});process.stdout.write("Done: the answer is in result.json.")`)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const res = await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(res.answer.shown).toHaveLength(1);

    writeAcceptedSettings(dir, commandSettings(fake(`process.stdout.write("I could not do it.")`)));
    const pv2 = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const bad = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv2.hash });
    expect(bad.status).toBe(422);
    expect(bad.json().detail).toMatch(/could not be read/);
  });

  it("is refused without the preview's hash, and the hash covers the whole argv and the timeout", async () => {
    const dir = demoDir();
    const spawnFn = vi.fn<SpawnFn>((cmd, args, opts) => spawn(cmd, args, opts));
    const c = client(dir, { bmoCommand: { spawn: spawnFn } });
    writeAcceptedSettings(dir, commandSettings(fake(`process.stdout.write(${JSON.stringify(GOOD)})`, "a")));
    const first = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const stale = await c.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) });
    expect(stale.status).toBe(409);
    expect(stale.json().stale).toBe(true);

    writeAcceptedSettings(dir, commandSettings(fake(`process.stdout.write(${JSON.stringify(GOOD)})`, "b")));
    const second = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(second.hash).not.toBe(first.hash);
    expect(second.destination.command.argv.at(-1)).toBe("b");
    // The command changed after the preview: the old hash no longer runs anything.
    expect((await c.post("/api/bmo/run", { ...EXPLAIN, hash: first.hash })).status).toBe(409);

    writeAcceptedSettings(dir, commandSettings(fake(`process.stdout.write(${JSON.stringify(GOOD)})`, "b"), { timeoutSeconds: 60 }));
    const third = await ok(c.post("/api/bmo/preview", EXPLAIN));
    expect(third.hash).not.toBe(second.hash);
    expect(third.destination.command.timeoutSeconds).toBe(60);
    expect(spawnFn).not.toHaveBeenCalled();
    expect((await c.post("/api/bmo/run", { ...EXPLAIN, hash: third.hash })).status).toBe(200);
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(spawnFn.mock.calls[0]![2]).toMatchObject({ shell: false, detached: true });
  });

  it("kills a program that prints past the output cap, and one that runs past the timeout", async () => {
    const dir = demoDir();
    const pidFile = path.join(tmpDir(), "pid");
    writeAcceptedSettings(dir, commandSettings(flooder(pidFile)));
    const c = client(dir, { bmoCommand: { timeoutMs: 20_000 } });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const big = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(big.status).toBe(413);
    expect(big.json().detail).toMatch(/printed more than \d+ bytes; dp stopped it/);
    expect(await waitGone(Number(fs.readFileSync(pidFile, "utf-8")))).toBe(true);

    writeAcceptedSettings(dir, commandSettings(sleeper(pidFile)));
    const slow = client(dir, { bmoCommand: { timeoutMs: 400 } });
    const pv2 = await ok(slow.post("/api/bmo/preview", EXPLAIN));
    const late = await slow.post("/api/bmo/run", { ...EXPLAIN, hash: pv2.hash });
    expect(late.status).toBe(502);
    expect(late.json().detail).toBe("The command did not answer within 0.4 s.");
    expect(await waitGone(Number(fs.readFileSync(pidFile, "utf-8")))).toBe(true);
  });

  it("names a non-zero exit without the program's standard error, and a program that is not found", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, commandSettings(fake(`process.stderr.write("login failed with ${SECRET}\\nmore\\n");process.exit(3)`)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(r.status).toBe(502);
    expect(r.json().detail).toBe("The command ended with code 3.");
    expect(r.text).not.toContain(SECRET);
    expect(r.text).not.toContain("login failed");

    writeAcceptedSettings(dir, commandSettings(["dp-no-such-program-w25b"]));
    const pv2 = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const missing = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv2.hash });
    expect(missing.status).toBe(502);
    expect(missing.json().detail).toBe("dp could not start dp-no-such-program-w25b: not found.");
  });

  it("starts nothing with LLM use off, on a read-only server, or for an import task", async () => {
    const dir = demoDir();
    const spawnFn = watchedSpawn();
    writeAcceptedSettings(dir, { ...commandSettings(["my-agent"]), enabled: false });
    const c = client(dir, { bmoCommand: { spawn: spawnFn } });
    expect((await c.post("/api/bmo/preview", EXPLAIN)).status).toBe(409);
    expect((await c.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) })).status).toBe(409);
    expect((await ok(c.post("/api/bmo/test", { route: "command" }))).result).toBe("refused");

    writeAcceptedSettings(dir, commandSettings(["my-agent"]));
    const ro = client(dir, { readOnly: true, bmoCommand: { spawn: spawnFn } });
    const st = await ok(ro.get("/api/bmo"));
    expect(st.canRun.ok).toBe(false);
    expect(st.canRun.reason).toMatch(/read-only/);
    expect((await ro.post("/api/bmo/preview", EXPLAIN)).status).toBe(403);
    expect((await ro.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) })).status).toBe(403);

    const imp = await c.post("/api/bmo/preview", { task: "describe-to-model", text: "A shop with a web app and a database." });
    expect(imp.status).toBe(422);
    expect(imp.json().detail).toMatch(/Import page/);
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("changing the command needs bmo.settings", async () => {
    const dir = demoDir();
    const c = client(dir, { users: true });
    const body = commandSettings(["my-agent", "--print"]);
    for (const who of ["engineer", "viewer"]) expect((await (await c.as(who)).put("/api/bmo/settings", body)).status).toBe(403);
    const arch = await c.as("architect");
    const st = await ok(arch.put("/api/bmo/settings", body));
    expect(st.settings.command).toEqual({ argv: ["my-agent", "--print"] });
    const bad = await arch.put("/api/bmo/settings", commandSettings(["./my-agent"]));
    expect(bad.status).toBe(422);
    expect(bad.json().errors[0].pointer).toBe("/command/argv/0");
    expect((await client(demoDir(), { readOnly: true }).put("/api/bmo/settings", body)).status).toBe(403);
  });
});

describe("the end of a run (code review)", () => {
  it("ends when the program exits, even when a helper it left holds the pipes; the helper is killed", async () => {
    const pidFile = path.join(tmpDir(), "helper-pid");
    // The helper inherits standard output and error and would keep them open for 8 s.
    const js = `const {spawn}=require("child_process");const h=spawn(process.execPath,["-e","setTimeout(()=>{},8000)"],{stdio:["ignore","inherit","inherit"]});require("fs").writeFileSync(${JSON.stringify(pidFile)},String(h.pid));process.stdout.write(${JSON.stringify(GOOD)},()=>process.exit(0));`;
    const t0 = Date.now();
    const r = await runCommand({ argv: fake(js), cwd: tmpDir(), stdin: "", timeoutMs: 6000 });
    expect(r).toEqual({ ok: true, stdout: GOOD });
    expect(Date.now() - t0).toBeLessThan(4000);
    expect(await waitGone(Number(fs.readFileSync(pidFile, "utf-8")))).toBe(true);
  }, 15_000);

  it("an aborted request kills the program's group and the run is cancelled", async () => {
    const pidFile = path.join(tmpDir(), "pid");
    const ac = new AbortController();
    const run = runCommand({ argv: sleeper(pidFile), cwd: tmpDir(), stdin: "", timeoutMs: 10_000, signal: ac.signal });
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((res) => setTimeout(res, 50));
    ac.abort();
    const r = await run;
    expect(r).toMatchObject({ ok: false, why: "cancelled" });
    expect(await waitGone(Number(fs.readFileSync(pidFile, "utf-8")))).toBe(true);
  }, 15_000);

  it("a server request that is aborted (the browser went away) kills the program", async () => {
    const dir = demoDir();
    const pidFile = path.join(tmpDir(), "pid");
    writeAcceptedSettings(dir, commandSettings(sleeper(pidFile)));
    const c = client(dir, { bmoCommand: { timeoutMs: 15_000 } });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const ac = new AbortController();
    const req = new Request("http://127.0.0.1:8765/api/bmo/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...EXPLAIN, hash: pv.hash }),
      signal: ac.signal,
    });
    const res = c.app.request(req);
    for (let i = 0; i < 100 && !(fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf-8")); i++) await new Promise((r) => setTimeout(r, 50));
    const pid = Number(fs.readFileSync(pidFile, "utf-8"));
    ac.abort();
    const r = await res;
    expect(r.status).toBe(502);
    expect((await r.json()).detail).toBe("The run was cancelled.");
    expect(await waitGone(pid)).toBe(true);
  }, 20_000);

  it("HTTP answers never carry the program's standard error: the run and the Test", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, commandSettings(fake(`process.stderr.write("login failed: password=hunter2hunter2\\n");process.exit(1)`)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(r.status).toBe(502);
    expect(r.json().detail).toBe("The command ended with code 1.");
    const t = await c.post("/api/bmo/test", { route: "command" });
    expect(t.status).toBe(200);
    expect(t.json()).toMatchObject({ result: "refused", reason: "The command ended with code 1." });
    for (const x of [r, t]) {
      expect(x.text).not.toContain("hunter2");
      expect(x.text).not.toContain("login failed");
    }
    // The run log has no standard error either.
    const runs = runsDir(path.join(dir, ".dp"));
    for (const f of fs.readdirSync(runs)) expect(fs.readFileSync(path.join(runs, f), "utf-8")).not.toContain("hunter2");
  });

  it("runs one command at a time per project: a second run, or a Test, while one is going is refused with 409", async () => {
    const dir = demoDir();
    // The program says it was started, then waits to be let go: nothing depends on how long anything takes.
    const tmp = tmpDir();
    const [started, release] = [path.join(tmp, "started"), path.join(tmp, "release")];
    const gated = `const fs=require("fs");fs.writeFileSync(${JSON.stringify(started)},"");const t=setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)})){clearInterval(t);process.stdout.write(${JSON.stringify(GOOD)});}},20);`;
    writeAcceptedSettings(dir, commandSettings(fake(gated)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const busy = "A command run is already going on in this project; wait for it to finish.";
    const run = () => c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    const both = [run(), run()];
    // Only the refused one can answer while the program waits.
    const first = await Promise.race(both);
    expect([first.status, first.json().detail]).toEqual([409, busy]);
    fs.writeFileSync(release, "");
    expect((await Promise.all(both)).map((x) => x.status).sort()).toEqual([200, 409]);
    fs.rmSync(release);
    fs.rmSync(started);
    const going = run();
    await vi.waitFor(() => expect(fs.existsSync(started)).toBe(true), { timeout: 5000 });
    const test = await c.post("/api/bmo/test", { route: "command" });
    expect(test.status).toBe(409);
    expect(test.json().detail).toBe(busy);
    fs.writeFileSync(release, "");
    expect((await going).status).toBe(200);
    // Released afterwards: the next run goes.
    expect((await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash })).status).toBe(200);
  }, 20_000);

  it("the preview of a command run has no cost estimate, whatever price the settings keep", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, commandSettings(["my-agent"], { provider: "anthropic", pricePerMTok: { input: 3, output: 15 } }));
    const pv = await ok(client(dir).post("/api/bmo/preview", EXPLAIN));
    expect(pv.destination.provider).toBe("command");
    expect(pv.estCost).toBeNull();
  });
});

describe("Test for the command route", () => {
  it("works, refused and unreachable; the program gets only the word ping", async () => {
    const dir = demoDir();
    const out = path.join(tmpDir(), "seen.json");
    const c = client(dir);
    writeAcceptedSettings(dir, commandSettings(recorder(out, "pong")));
    const works = await ok(c.post("/api/bmo/test", { route: "command" }));
    expect(works).toMatchObject({ route: "command", result: "works" });
    const seen = JSON.parse(fs.readFileSync(out, "utf-8"));
    expect(seen.stdin).toBe("ping");
    expect(seen.env.DP_SECRET_KEY).toBeUndefined();
    expect(JSON.stringify(works)).not.toContain("pong");

    writeAcceptedSettings(dir, commandSettings(fake("process.exit(2)")));
    expect(await ok(c.post("/api/bmo/test", {}))).toMatchObject({ route: "command", result: "refused" });
    writeAcceptedSettings(dir, commandSettings(["dp-no-such-program-w25b"]));
    expect(await ok(c.post("/api/bmo/test", {}))).toMatchObject({ result: "unreachable", reason: "dp could not start dp-no-such-program-w25b: not found." });
    writeAcceptedSettings(dir, commandSettings(sleeper(path.join(tmpDir(), "pid"))));
    expect(await ok(client(dir, { bmoCommand: { timeoutMs: 300 } }).post("/api/bmo/test", {}))).toMatchObject({ result: "unreachable" });
  });

  it("at hub level runs in a new temporary folder, removed afterwards", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const out = path.join(tmpDir(), "seen.json");
    writeAcceptedSettings(hub, commandSettings(recorder(out, "pong")));
    const { app } = createHubApp(hub);
    const c = new Client("", {}, app);
    expect(await ok(c.post("/api/bmo/test", { route: "command" }))).toMatchObject({ route: "command", result: "works" });
    const cwd = JSON.parse(fs.readFileSync(out, "utf-8")).cwd as string;
    expect(path.basename(cwd)).toMatch(/^dp-bmo-test-/);
    expect(fs.realpathSync(path.dirname(cwd))).toBe(fs.realpathSync(os.tmpdir()));
    expect(fs.existsSync(cwd)).toBe(false);
  });
});

describe("dp bmo with the backend command", () => {
  const tsx = path.resolve("node_modules", ".bin", "tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

  it("set takes the arguments in order, status shows them, run previews the command and --yes-send runs it", () => {
    const dir = demoDir();
    const js = `process.stdout.write(${JSON.stringify(GOOD)})`;
    const set = dp("bmo", "set", dir, "--backend", "command", "--command-arg", NODE, "--command-arg", "-e", "--command-arg", js, "--command-timeout", "60");
    expect(set.status, set.stderr).toBe(0);
    expect(readSettings(dir).command).toEqual({ argv: [NODE, "-e", js], timeoutSeconds: 60 });
    const st = dp("bmo", "status", dir);
    expect(st.stdout).toContain("route: command");
    expect(st.stdout).toContain(`command:     ${NODE} -e '`);
    expect(st.stdout).toContain("dp runs this program with the prompt on its standard input; no shell.");

    const args = ["bmo", "run", "explain", dir, "--diagram", EXPLAIN.diagram];
    const pv = dp(...args);
    expect(pv.status).toBe(1);
    expect(pv.stderr).toContain("would be given to your own agent program");
    expect(pv.stderr).toContain(`command:  ${NODE} -e`);
    expect(pv.stderr).toContain("Nothing was run.");
    const run = dp(...args, "--yes-send");
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toContain(`- ${STATEMENT} [model: api-application]`);

    // The leftover provider, model and credential are not shown: the program runs on this machine.
    expect(st.stdout).toContain("sends to:    (nowhere: a program on this machine)");
    expect(st.stdout).not.toMatch(/^\s*(provider|model|credential):/m);

    expect(dp("bmo", "set", dir, "--command-arg", "./agent").status).toBe(1);
    expect(dp("bmo", "set", dir, "--backend", "handoff", "--clear-command").status).toBe(0);
    expect(readSettings(dir).command).toBeUndefined();
  });

  it("run prints the first line of the program's standard error, masked and cut short, after the failure", () => {
    const dir = demoDir();
    const js = `process.stderr.write("login failed: ${SECRET} ${"x".repeat(400)}\\nsecond line\\n");process.exit(4)`;
    expect(dp("bmo", "set", dir, "--backend", "command", "--command-arg", NODE, "--command-arg", "-e", "--command-arg", js).status).toBe(0);
    const run = dp("bmo", "run", "explain", dir, "--diagram", EXPLAIN.diagram, "--yes-send");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("The command ended with code 4.");
    const said = run.stderr.split("\n").find((l) => l.startsWith("The program said: "));
    expect(said).toBeDefined();
    expect(said).toContain("login failed: ");
    expect(said).not.toContain(SECRET);
    expect(said!.length).toBeLessThanOrEqual("The program said: ".length + 200);
    // Only the first line: the second is never printed on a line of its own.
    expect(run.stderr.split("\n")).not.toContain("second line");
  }, 60_000);
});

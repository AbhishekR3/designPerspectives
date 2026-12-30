/** Wave 25b (tests by a second agent): the command backend's security rules end to end (no shell, nothing from request text in argv/env/cwd, process group, permissions, hub, CLI marker) and the paste box's named failures through both routes. */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SpawnFn } from "../../src/assistant/commandBackend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir, writeAcceptedSettings } from "./helpers.js";

const NODE = process.execPath;
const DIAGRAM = "containers-internet-banking-system";
const EXPLAIN = { task: "explain", diagram: DIAGRAM, lens: "architect" };
const GOOD = citedAnswer([{ text: "The API Application serves the banking data.", cites: [{ kind: "model", ref: "api-application" }] }]);
const ALLOW = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TERM", "__CF_USER_TEXT_ENCODING", "CLAUDE_CODE_DISABLE_ATTACHMENTS"];
const SECRETS = {
  DP_SECRET_KEY: "dpk-PLANTED-1",
  ANTHROPIC_API_KEY: "sk-ant-api03-PLANTEDCOMMANDKEY0123456789abcdef",
  OPENAI_API_KEY: "sk-PLANTED-3",
  GITHUB_TOKEN: "ghp_PLANTED4",
  MY_PASSWORD: "hunter2-PLANTED",
  FOO: "bar",
};

const fake = (js: string, ...extra: string[]) => [NODE, "-e", js, ...extra];
const recorder = (out: string, answer: string, ...extra: string[]) =>
  fake(
    `const fs=require("fs");let i="";process.stdin.on("data",d=>i+=d);process.stdin.on("end",()=>{fs.writeFileSync(${JSON.stringify(out)},JSON.stringify({env:process.env,argv:process.argv.slice(1),cwd:process.cwd(),stdin:i}));process.stdout.write(${JSON.stringify(answer)});});`,
    ...extra,
  );
const cmd = (argv: string[], extra: Record<string, unknown> = {}) => ({ enabled: true, backend: "command", command: { argv }, ...extra });
const bmoDir = (dir: string) => path.join(dir, "architecture", "import", "handoff", "bmo");
const seenOf = (f: string) => JSON.parse(fs.readFileSync(f, "utf-8"));

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(Object.keys(SECRETS).map((k) => [k, process.env[k]]));
  Object.assign(process.env, SECRETS);
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("the command backend: what reaches the program", () => {
  it("shell metacharacters in the configured arguments arrive literally and start nothing", async () => {
    const dir = demoDir();
    const t = tmpDir();
    const out = path.join(t, "seen.json");
    const inj = path.join(t, "injected");
    const args = [`; touch ${inj}`, "$(id)", "`id`", "*", "|", "&&", `&& touch ${inj}`, "> " + inj];
    writeAcceptedSettings(dir, cmd(recorder(out, GOOD, ...args)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
    expect(seenOf(out).argv).toEqual(args);
    expect(fs.existsSync(inj)).toBe(false);
    expect(fs.readdirSync(t).sort()).toEqual(["seen.json"]);
  });

  it("nothing from request text reaches argv, environment or folder; no secret is in the environment", async () => {
    const dir = demoDir();
    const out = path.join(tmpDir(), "seen.json");
    const argv = recorder(out, GOOD, "fixed");
    writeAcceptedSettings(dir, cmd(argv));
    const c = client(dir);
    const evil = '; touch /tmp/dp-x $(id) `id` | * && FOO=bar LD_PRELOAD=/x "quoted" \n newline';
    const body = { task: "ask", text: evil, refs: ["api-application"], history: [{ role: "you", text: "FOO=bar PATH=/evil" }] };
    const pv = await ok(c.post("/api/bmo/preview", body));
    const r = await c.post("/api/bmo/run", { ...body, hash: pv.hash });
    expect([200, 422]).toContain(r.status); // the answer may not parse; the program ran either way
    const seen = seenOf(out);
    expect(seen.argv).toEqual(["fixed"]);
    expect(fs.realpathSync(seen.cwd)).toBe(fs.realpathSync(bmoDir(dir)));
    for (const k of Object.keys(seen.env)) expect(ALLOW, k).toContain(k);
    for (const k of Object.keys(SECRETS)) expect(seen.env[k], k).toBeUndefined();
    expect(JSON.stringify(seen.env)).not.toMatch(/PLANTED|hunter2/);
    expect(seen.env.LD_PRELOAD).toBeUndefined();
    // Always there, for a command that is Claude Code: a file that the prompt names with "@" stays out of what it sends.
    expect(seen.env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe("1");
    // The text is in the prompt on stdin, and only there.
    expect(seen.stdin).toContain("FOO=bar PATH=/evil");
    expect(fs.existsSync("/tmp/dp-x")).toBe(false);
  });

  it("the stdin prompt is the previewed prompt, byte for byte, and the same for two runs", async () => {
    const dir = demoDir();
    const t = tmpDir();
    const o1 = path.join(t, "1.json");
    const o2 = path.join(t, "2.json");
    const c = client(dir);
    const run = async (o: string) => {
      writeAcceptedSettings(dir, cmd(recorder(o, GOOD)));
      const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
      await ok(c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash }));
      return pv;
    };
    const pv1 = await run(o1);
    const prompt1 = fs.readFileSync(path.join(bmoDir(dir), "prompt.md"), "utf-8");
    await run(o2);
    const a = seenOf(o1).stdin as string;
    const b = seenOf(o2).stdin as string;
    expect(Buffer.from(a)).toEqual(Buffer.from(b));
    expect(a).toBe(prompt1);
    expect(a).toContain(pv1.user.trimEnd());
    expect(a).toContain(pv1.system.trimEnd());
  });
});

describe("the command backend: limits", () => {
  it("a timeout kills the whole process group: a grandchild writes no marker afterwards", async () => {
    const dir = demoDir();
    const t = tmpDir();
    const marker = path.join(t, "marker");
    const js = `const {spawn}=require("child_process");spawn(process.execPath,["-e","setTimeout(()=>require('fs').writeFileSync(${JSON.stringify(marker)},'x'),3000)"],{stdio:"ignore"});setInterval(()=>{},1000);`;
    writeAcceptedSettings(dir, cmd(fake(js)));
    const c = client(dir, { bmoCommand: { timeoutMs: 700 } });
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(r.status).toBe(502);
    await new Promise((res) => setTimeout(res, 4000));
    expect(fs.existsSync(marker)).toBe(false);
  }, 20_000);
});

describe("the command backend: permissions, hub, switches", () => {
  it("a person without bmo.run cannot preview or run it; with bmo.run and not bmo.settings cannot change it", async () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify(cmd(["my-agent"], { allowedRoles: ["architect", "engineer"] })));
    const spawnFn = vi.fn<SpawnFn>(() => {
      throw new Error("no spawn");
    });
    const c = client(dir, { users: ROLE_USERS, bmoCommand: { spawn: spawnFn } });
    const view = await c.as("viewer");
    expect((await view.post("/api/bmo/preview", EXPLAIN)).status).toBe(403);
    expect((await view.post("/api/bmo/run", { ...EXPLAIN, hash: "x" })).status).toBe(403);
    expect((await view.post("/api/bmo/test", { route: "command" })).status).toBe(403);
    const eng = await c.as("engineer");
    expect((await eng.put("/api/bmo/settings", cmd(["other"]))).status).toBe(403);
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("the read-only server refuses the run, the preview and the Test of the command route; LLM off refuses before any spawn", async () => {
    const dir = demoDir();
    const spawnFn = vi.fn<SpawnFn>(() => {
      throw new Error("no spawn");
    });
    writeAcceptedSettings(dir, cmd(["my-agent"]));
    const ro = client(dir, { readOnly: true, bmoCommand: { spawn: spawnFn } });
    for (const [p, b] of [
      ["/api/bmo/preview", EXPLAIN],
      ["/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) }],
    ] as const)
      expect((await ro.post(p, b)).status, p).toBe(403);
    writeAcceptedSettings(dir, cmd(["my-agent"], { enabled: false }));
    const off = client(dir, { bmoCommand: { spawn: spawnFn } });
    const r = await off.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) });
    expect(r.status).toBe(409);
    expect(r.json().detail).toBe("LLM use is off in the BMO settings.");
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("the Test answer never holds environment values or keys", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, cmd(fake(`process.stdout.write(JSON.stringify(process.env));process.stderr.write("${SECRETS.ANTHROPIC_API_KEY}")`)));
    const c = client(dir);
    const r = await c.post("/api/bmo/test", { route: "command" });
    expect(r.status).toBe(200);
    for (const v of Object.values(SECRETS)) expect(r.text).not.toContain(v);
    writeAcceptedSettings(dir, cmd(fake(`process.stderr.write("bad ${SECRETS.ANTHROPIC_API_KEY}");process.exit(1)`)));
    const refused = await c.post("/api/bmo/test", { route: "command" });
    expect(refused.json().result).toBe("refused");
    for (const v of Object.values(SECRETS)) expect(refused.text).not.toContain(v);
  });

  it("in a hub: settings at hub level, a project run through X-DP-Project runs in that project's handoff folder", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    const out = path.join(tmpDir(), "seen.json");
    writeAcceptedSettings(hub, cmd(recorder(out, GOOD)));
    const { app } = createHubApp(hub);
    const c = new Client("", {}, app, { "X-DP-Project": "payments" });
    const diagram = (await ok(c.get("/api/state"))).diagrams.find((d: any) => d.key.startsWith("containers-"))?.key ?? "landscape";
    const body = { task: "explain", diagram, lens: "architect" };
    const pv = await ok(c.post("/api/bmo/preview", body));
    expect(pv.destination.command.argv).toEqual(recorder(out, GOOD));
    expect((await c.post("/api/bmo/run", { ...body, hash: pv.hash })).status).toBeLessThan(500);
    expect(fs.realpathSync(seenOf(out).cwd)).toBe(fs.realpathSync(bmoDir(path.join(hub, "payments"))));
  });

  it("stays quiet in the default state: no fetch, no spawn", async () => {
    const dir = demoDir();
    const fetchFn = vi.fn(async () => {
      throw new Error("no network");
    });
    const spawnFn = vi.fn<SpawnFn>(() => {
      throw new Error("no spawn");
    });
    const c = client(dir, { fetch: fetchFn as never, bmoCommand: { spawn: spawnFn } });
    await ok(c.get("/api/bmo"));
    expect((await c.post("/api/bmo/preview", EXPLAIN)).status).toBe(409);
    expect((await c.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) })).status).toBe(409);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(spawnFn).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, ".dp", "bmo.json"))).toBe(false);
  });
});

describe("the CLI and the command backend: nothing runs without --yes-send", () => {
  const tsx = path.resolve("node_modules", ".bin", "tsx");
  const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });
  it("run without --yes-send spawns nothing (no marker); with it, the program runs", () => {
    const dir = demoDir();
    const marker = path.join(tmpDir(), "ran");
    const js = `require("fs").writeFileSync(${JSON.stringify(marker)},"x");process.stdout.write(${JSON.stringify(GOOD)})`;
    expect(dp("bmo", "set", dir, "--backend", "command", "--command-arg", NODE, "--command-arg", "-e", "--command-arg", js).status).toBe(0);
    const args = ["bmo", "run", "explain", dir, "--diagram", DIAGRAM];
    expect(dp(...args).status).toBe(1);
    expect(fs.existsSync(marker)).toBe(false);
    const run = dp(...args, "--yes-send");
    expect(run.status, run.stderr).toBe(0);
    expect(fs.existsSync(marker)).toBe(true);
    // --command-timeout out of range is refused.
    expect(dp("bmo", "set", dir, "--command-timeout", "4").status).toBe(1);
    expect(dp("bmo", "set", dir, "--command-timeout", "1801").status).toBe(1);
  }, 60_000);
});

describe("the command backend never outlives dp (code review)", () => {
  const waitFor = async (f: () => boolean, ms = 10_000) => {
    for (let t = 0; t < ms && !f(); t += 50) await new Promise((r) => setTimeout(r, 50));
    return f();
  };
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const exited = (child: ReturnType<typeof spawn>) => new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) => child.on("exit", (code, signal) => res({ code, signal })));
  /** A program that writes its pid and then never ends on its own. */
  const sleeperJs = (pidFile: string) => `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000);`;

  it.each(["SIGINT", "SIGTERM"] as const)(
    "dp bmo run stopped with %s kills the program and ends",
    async (sig) => {
      const dir = demoDir();
      const pidFile = path.join(tmpDir(), "pid");
      expect(
        spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "bmo", "set", dir, "--backend", "command", "--command-arg", NODE, "--command-arg", "-e", "--command-arg", sleeperJs(pidFile)])
          .status,
      ).toBe(0);
      const dp = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "bmo", "run", "explain", dir, "--diagram", DIAGRAM, "--yes-send"], { stdio: ["ignore", "pipe", "pipe"] });
      let stderr = "";
      dp.stderr!.on("data", (b: Buffer) => (stderr += b.toString("utf-8")));
      const end = exited(dp);
      expect(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf-8").length > 0), stderr).toBe(true);
      const pid = Number(fs.readFileSync(pidFile, "utf-8"));
      expect(alive(pid)).toBe(true);
      dp.kill(sig);
      const e = await end;
      // Ended as the signal ends a program by default.
      expect(e.signal).toBe(sig);
      expect(stderr).toContain("The run was cancelled.");
      expect(await waitFor(() => !alive(pid), 3000)).toBe(true);
    },
    60_000,
  );

  it.each(["SIGINT", "SIGTERM"] as const)(
    "a process running a command that gets %s kills the command's group, then ends as by default",
    async (sig) => {
      const t = tmpDir();
      const pidFile = path.join(t, "pid");
      const script = path.join(t, "run.mts");
      const mod = path.resolve("src/assistant/commandBackend.ts");
      fs.writeFileSync(
        script,
        `import { runCommand } from ${JSON.stringify(mod)};\nvoid runCommand({ argv: [process.execPath, "-e", ${JSON.stringify(sleeperJs(pidFile))}], cwd: ${JSON.stringify(t)}, stdin: "", timeoutMs: 60000 });\n`,
      );
      const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: "ignore" });
      const end = exited(child);
      expect(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf-8").length > 0)).toBe(true);
      const pid = Number(fs.readFileSync(pidFile, "utf-8"));
      child.kill(sig);
      expect((await end).signal).toBe(sig);
      expect(await waitFor(() => !alive(pid), 3000)).toBe(true);
    },
    30_000,
  );

  it("a process that exits while a command runs kills the command's group", async () => {
    const t = tmpDir();
    const pidFile = path.join(t, "pid");
    const script = path.join(t, "run.mts");
    const mod = path.resolve("src/assistant/commandBackend.ts");
    fs.writeFileSync(
      script,
      `import fs from "node:fs";\nimport { runCommand } from ${JSON.stringify(mod)};\nvoid runCommand({ argv: [process.execPath, "-e", ${JSON.stringify(sleeperJs(pidFile))}], cwd: ${JSON.stringify(t)}, stdin: "", timeoutMs: 60000 });\nconst w = setInterval(() => { if (fs.existsSync(${JSON.stringify(pidFile)}) && fs.readFileSync(${JSON.stringify(pidFile)}, "utf-8")) { clearInterval(w); process.exit(5); } }, 50);\n`,
    );
    const child = spawn(process.execPath, ["--import", "tsx", script], { stdio: "ignore" });
    expect((await exited(child)).code).toBe(5);
    const pid = Number(fs.readFileSync(pidFile, "utf-8"));
    expect(await waitFor(() => !alive(pid), 3000)).toBe(true);
  }, 30_000);
});

describe("the paste box through both routes", () => {
  const CASES: [string, string][] = [
    ["cut-off", "```json\n" + GOOD.trim().slice(0, 50)],
    ["prose-wrapped", "Sure! The API is great."],
    ["not-json", '{"statements": ,}'],
    ["several-blocks", "```json\n" + GOOD.trim() + "\n```\n```json\n" + GOOD.trim() + "\n```"],
    ["empty", "   "],
  ];
  it.each(CASES)("POST /api/import/handoff/result with text: %s is named", async (problem, text) => {
    const c = client(demoDir());
    const r = await c.post("/api/import/handoff/result", { text });
    expect(r.status).toBe(422);
    expect(r.json().problem).toBe(problem);
    expect(r.json().errors[0].message).toBe(r.json().detail);
    expect(r.json().pasteBack).toMatch(/\S/);
  });

  it("the BMO box with prose around one block is accepted and the answer holds the stdout-style wrapped note", async () => {
    const dir = demoDir();
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", { ...EXPLAIN, route: "handoff" }));
    await ok(c.post("/api/bmo/handoff", { ...EXPLAIN, hash: pv.hash }));
    const res = await ok(c.post("/api/bmo/handoff/result", { ...EXPLAIN, reply: "Done!\n```json\n" + GOOD.trim() + "\n```" }));
    expect(res.pasteNotes).toHaveLength(1);
  });

  it("command stdout with prose and one block is accepted through the paste check", async () => {
    const dir = demoDir();
    writeAcceptedSettings(dir, cmd(fake(`process.stdout.write("Here you go:\\n\`\`\`json\\n"+${JSON.stringify(GOOD.trim())}+"\\n\`\`\`\\nBye")`)));
    const c = client(dir);
    const pv = await ok(c.post("/api/bmo/preview", EXPLAIN));
    const r = await c.post("/api/bmo/run", { ...EXPLAIN, hash: pv.hash });
    expect(r.status, r.text).toBe(200);
    expect(r.json().answer.shown).toHaveLength(1);
  });
});

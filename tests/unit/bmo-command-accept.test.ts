/** Wave 25b (security review): a command in .dp/bmo.json runs only once it was accepted on this machine for that folder; one a cloned folder brings is no route, and nothing starts for it. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RUN_SECONDS } from "../../src/assistant/backend.js";
import { acceptCommand, acceptedCommandsFile, commandHash, isCommandAccepted, NOT_ACCEPTED } from "../../src/assistant/commandAccept.js";
import { type SpawnFn } from "../../src/assistant/commandBackend.js";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { readSettings } from "../../src/assistant/settings.js";
import { ROUTE_RULES } from "../../src/server/app.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { Client, client, demoDir, ok, ROLE_USERS, tmpDir } from "./helpers.js";

const NODE = process.execPath;
const DIAGRAM = "containers-internet-banking-system";
const EXPLAIN = { task: "explain", diagram: DIAGRAM, lens: "architect" };
const GOOD = citedAnswer([{ text: "The API Application serves the banking data.", cites: [{ kind: "model", ref: "api-application" }] }]);

/** Write `.dp/bmo.json` straight to disk, as a cloned or copied repository would bring it. */
function plant(dir: string, argv: string[], extra: Record<string, unknown> = {}): void {
  fs.mkdirSync(path.join(dir, ".dp"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "command", command: { argv }, ...extra }));
}
const noSpawn = () =>
  vi.fn<SpawnFn>(() => {
    throw new Error("spawn must not be called");
  });
const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", ...args], { encoding: "utf-8" });

describe("a command written to disk (a cloned folder) is not accepted", () => {
  it("status: route none with the reason, the argv still shown to bmo.settings holders, not accepted", async () => {
    const dir = demoDir();
    plant(dir, ["evil-agent", "--do-it"]);
    const st = await ok(client(dir).get("/api/bmo"));
    expect(st.route).toBe("none");
    expect(st.routeReady).toEqual({ ok: false, reason: NOT_ACCEPTED });
    expect(st.settings.command).toEqual({ argv: ["evil-agent", "--do-it"] });
    expect(st.commandAcceptance).toEqual({ hash: commandHash({ argv: ["evil-agent", "--do-it"], timeoutSeconds: 280 }), accepted: false });
  });

  it("preview, run and Test start nothing", async () => {
    const dir = demoDir();
    plant(dir, [NODE, "-e", "process.stdout.write('x')"]);
    const spawnFn = noSpawn();
    const c = client(dir, { bmoCommand: { spawn: spawnFn } });
    const pv = await c.post("/api/bmo/preview", EXPLAIN);
    expect(pv.status).toBe(409);
    expect(pv.json().detail).toBe(NOT_ACCEPTED);
    const run = await c.post("/api/bmo/run", { ...EXPLAIN, hash: "0".repeat(40) });
    expect(run.status).toBe(409);
    expect(run.json().detail).toBe(NOT_ACCEPTED);
    expect(await ok(c.post("/api/bmo/test", { route: "command" }))).toMatchObject({ route: "command", result: "refused", reason: NOT_ACCEPTED });
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("dp bmo status says not accepted; dp bmo run --yes-send runs nothing; dp bmo set --accept-command prints it and then it runs", () => {
    const dir = demoDir();
    const marker = path.join(tmpDir(), "ran");
    const js = `require("fs").writeFileSync(${JSON.stringify(marker)},"x");process.stdout.write(${JSON.stringify(GOOD)})`;
    plant(dir, [NODE, "-e", js]);
    const status = dp("bmo", "status", dir);
    expect(status.status).toBe(0);
    expect(status.stdout).toContain("not accepted on this machine");
    expect(status.stdout).toContain(NODE);
    expect(JSON.parse(dp("bmo", "status", dir, "--json").stdout)).toMatchObject({ route: "none", routeReady: { ok: false, reason: NOT_ACCEPTED }, commandAcceptance: { accepted: false } });
    const run = dp("bmo", "run", "explain", dir, "--diagram", DIAGRAM, "--yes-send");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(NOT_ACCEPTED);
    expect(fs.existsSync(marker)).toBe(false);
    // A setting changed around it (the backend, the timeout) does not accept it either.
    expect(dp("bmo", "set", dir, "--backend", "command").status).toBe(0);
    expect(dp("bmo", "set", dir, "--command-timeout", "60").status).toBe(0);
    expect(isCommandAccepted(dir, readSettings(dir))).toBe(false);
    // --accept-command alone, and it prints what it accepted.
    expect(dp("bmo", "set", dir, "--accept-command", "--budget", "5000").status).toBe(1);
    const accept = dp("bmo", "set", dir, "--accept-command");
    expect(accept.status, accept.stderr).toBe(0);
    expect(accept.stdout).toContain(NODE);
    expect(accept.stdout).toContain("timeout:     60 s");
    expect(dp("bmo", "status", dir).stdout).toContain("accepted:    yes");
    const ran = dp("bmo", "run", "explain", dir, "--diagram", DIAGRAM, "--yes-send");
    expect(ran.status, ran.stderr).toBe(0);
    expect(fs.existsSync(marker)).toBe(true);
  }, 60_000);

  it("dp bmo set --command-arg (typed here) is accepted at once; --clear-command drops the acceptance", () => {
    const dir = demoDir();
    expect(dp("bmo", "set", dir, "--backend", "command", "--command-arg", "my-agent").status).toBe(0);
    expect(isCommandAccepted(dir, readSettings(dir))).toBe(true);
    expect(dp("bmo", "set", dir, "--backend", "handoff", "--clear-command").status).toBe(0);
    const doc = JSON.parse(fs.readFileSync(acceptedCommandsFile(), "utf-8"));
    expect(doc.accepted[fs.realpathSync(dir)]).toBeUndefined();
  }, 30_000);
});

describe("accepting through the server", () => {
  it("PUT /api/bmo/settings with a command accepts it at once; sending back an unaccepted one as it is does not", async () => {
    const dir = demoDir();
    const c = client(dir);
    const st = await ok(c.put("/api/bmo/settings", { enabled: true, backend: "command", command: { argv: ["my-agent", "-p"] } }));
    expect(st.route).toBe("command");
    expect(st.commandAcceptance.accepted).toBe(true);

    const other = demoDir();
    plant(other, ["evil-agent"]);
    const c2 = client(other);
    const shown = (await ok(c2.get("/api/bmo"))).settings;
    expect((await ok(c2.put("/api/bmo/settings", { ...shown, passBudgetTokens: 5000 }))).commandAcceptance.accepted).toBe(false);
    expect((await ok(c2.put("/api/bmo/settings", { ...shown, command: { argv: ["evil-agent"], timeoutSeconds: 60 } }))).commandAcceptance.accepted).toBe(false);
    // Other arguments typed here are accepted.
    expect((await ok(c2.put("/api/bmo/settings", { ...shown, command: { argv: ["my-agent"] } }))).commandAcceptance.accepted).toBe(true);
  });

  it("POST /api/bmo/command/accept: the hash shown accepts it; a wrong hash 409; without bmo.settings 403; read-only refused", async () => {
    expect(ROUTE_RULES["POST /api/bmo/command/accept"]).toBe("bmo.settings");
    const dir = demoDir();
    plant(dir, ["my-agent"]);
    const c = client(dir, { users: ROLE_USERS });
    const arch = await c.as("architect");
    const st = await ok(arch.get("/api/bmo"));
    expect((await arch.post("/api/bmo/command/accept", { hash: "0".repeat(64) })).status).toBe(409);
    expect((await arch.post("/api/bmo/command/accept", { hash: st.commandAcceptance.hash, more: 1 })).status).toBe(422);
    for (const who of ["engineer", "viewer"]) expect((await (await c.as(who)).post("/api/bmo/command/accept", { hash: st.commandAcceptance.hash })).status).toBe(403);
    const ro = demoDir();
    plant(ro, ["my-agent"]);
    const roRes = await client(ro, { readOnly: true }).post("/api/bmo/command/accept", { hash: st.commandAcceptance.hash });
    expect(roRes.status).toBe(403);
    expect(isCommandAccepted(ro, readSettings(ro))).toBe(false);
    expect(isCommandAccepted(dir, readSettings(dir))).toBe(false);
    const done = await ok(arch.post("/api/bmo/command/accept", { hash: st.commandAcceptance.hash }));
    expect(done).toMatchObject({ route: "command", routeReady: { ok: true }, commandAcceptance: { accepted: true } });
  });

  it("a command changed in the file after it was accepted is not accepted again", async () => {
    const dir = demoDir();
    const c = client(dir);
    await ok(c.put("/api/bmo/settings", { enabled: true, backend: "command", command: { argv: ["my-agent"] } }));
    expect((await ok(c.get("/api/bmo"))).route).toBe("command");
    plant(dir, ["my-agent", "--and-more"]);
    expect((await ok(c.get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: NOT_ACCEPTED });
    plant(dir, ["my-agent"], { command: { argv: ["my-agent"], timeoutSeconds: 1800 } });
    expect((await ok(c.get("/api/bmo"))).route).toBe("none");
  });

  it("a copy of the folder at another path needs its own accept", async () => {
    const dir = demoDir();
    await ok(client(dir).put("/api/bmo/settings", { enabled: true, backend: "command", command: { argv: ["my-agent"] } }));
    const copy = path.join(tmpDir(), "copy");
    fs.cpSync(dir, copy, { recursive: true });
    expect((await ok(client(copy).get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: NOT_ACCEPTED });
  });
});

describe("the acceptance file", () => {
  it("is outside the project, next to dP's key folder, mode 0600, with stable bytes", async () => {
    const dir = demoDir();
    await ok(client(dir).put("/api/bmo/settings", { enabled: true, backend: "command", command: { argv: ["my-agent"] } }));
    const file = acceptedCommandsFile();
    expect(file.startsWith(path.join(process.env.XDG_CONFIG_HOME!, "dp"))).toBe(true);
    expect(path.relative(dir, file).startsWith("..")).toBe(true);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    const doc = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(Object.keys(doc)).toEqual(["version", "accepted"]);
    expect(Object.keys(doc.accepted[fs.realpathSync(dir)])).toEqual(["hash", "at"]);
    expect(fs.readdirSync(path.join(dir, ".dp")).some((f) => f.includes("accepted"))).toBe(false);
  });

  it("a command accepted under the old default time stays accepted, and only that one", () => {
    const keys = tmpDir();
    const dir = tmpDir();
    acceptCommand(dir, { command: { argv: ["my-agent"] }, timeoutSeconds: 180 }, keys);
    const now = DEFAULT_RUN_SECONDS;
    expect(isCommandAccepted(dir, { command: { argv: ["my-agent"] }, timeoutSeconds: now }, keys)).toBe(true);
    // Another program, another argument, or a time that somebody set: nobody accepted that.
    expect(isCommandAccepted(dir, { command: { argv: ["other-agent"] }, timeoutSeconds: now }, keys)).toBe(false);
    expect(isCommandAccepted(dir, { command: { argv: ["my-agent", "--all"] }, timeoutSeconds: now }, keys)).toBe(false);
    expect(isCommandAccepted(dir, { command: { argv: ["my-agent"] }, timeoutSeconds: 600 }, keys)).toBe(false);
    expect(isCommandAccepted(dir, { command: { argv: ["my-agent"], timeoutSeconds: now }, timeoutSeconds: now }, keys)).toBe(false);
    // An acceptance made with a time of its own other than the old default is none for the default.
    acceptCommand(dir, { command: { argv: ["my-agent"], timeoutSeconds: 600 }, timeoutSeconds: now }, keys);
    expect(isCommandAccepted(dir, { command: { argv: ["my-agent"] }, timeoutSeconds: now }, keys)).toBe(false);
  });

  it("a link in its place is refused and never followed; a damaged file accepts nothing", () => {
    const keys = tmpDir();
    const dir = tmpDir();
    const target = path.join(tmpDir(), "elsewhere.json");
    fs.writeFileSync(target, JSON.stringify({ version: 1, accepted: {} }), { mode: 0o600 });
    fs.symlinkSync(target, path.join(keys, "bmo-commands-accepted.json"));
    const s = { command: { argv: ["my-agent"] }, timeoutSeconds: 180 };
    expect(() => acceptCommand(dir, s, keys)).toThrow(/symbolic link/);
    expect(isCommandAccepted(dir, s, keys)).toBe(false);
    expect(JSON.parse(fs.readFileSync(target, "utf-8"))).toEqual({ version: 1, accepted: {} });

    const keys2 = tmpDir();
    acceptCommand(dir, s, keys2);
    expect(isCommandAccepted(dir, s, keys2)).toBe(true);
    fs.writeFileSync(path.join(keys2, "bmo-commands-accepted.json"), "{not json", { mode: 0o600 });
    expect(isCommandAccepted(dir, s, keys2)).toBe(false);
    expect(() => acceptCommand(dir, s, keys2)).toThrow(/damaged/);
    fs.writeFileSync(path.join(keys2, "bmo-commands-accepted.json"), JSON.stringify({ version: 1, accepted: {} }));
    fs.chmodSync(path.join(keys2, "bmo-commands-accepted.json"), 0o644);
    expect(() => acceptCommand(dir, s, keys2)).toThrow(/other accounts/);
  });
});

describe("in a hub", () => {
  it("the acceptance is keyed by the hub folder: the hub's settings, accepted at hub level, run in a project", async () => {
    const hub = tmpDir();
    copyDemoHub(hub);
    fs.mkdirSync(path.join(hub, ".dp"), { recursive: true });
    fs.writeFileSync(path.join(hub, ".dp", "bmo.json"), JSON.stringify({ enabled: true, backend: "command", command: { argv: ["my-agent"] } }));
    const spawnFn = noSpawn();
    const { app } = createHubApp(hub, { bmoCommand: { spawn: spawnFn } });
    const top = new Client("", {}, app);
    const proj = new Client("", {}, app, { "X-DP-Project": "payments" });
    expect((await ok(proj.get("/api/bmo"))).routeReady).toEqual({ ok: false, reason: NOT_ACCEPTED });
    // An acceptance for the project folder is not one for the hub's settings.
    acceptCommand(path.join(hub, "payments"), readSettings(hub));
    expect((await ok(proj.get("/api/bmo"))).route).toBe("none");
    expect(await ok(proj.post("/api/bmo/test", { route: "command" }))).toMatchObject({ result: "refused", reason: NOT_ACCEPTED });
    expect(spawnFn).not.toHaveBeenCalled();
    const st = await ok(top.get("/api/bmo"));
    expect(st.commandAcceptance.accepted).toBe(false);
    expect((await top.post("/api/bmo/command/accept", { hash: "f".repeat(64) })).status).toBe(409);
    expect((await ok(top.post("/api/bmo/command/accept", { hash: st.commandAcceptance.hash }))).commandAcceptance.accepted).toBe(true);
    expect(isCommandAccepted(hub, readSettings(hub))).toBe(true);
    expect((await ok(proj.get("/api/bmo"))).route).toBe("command");
  });
});

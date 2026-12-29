/** `dp mcp` as an AI app starts it (Wave 36, PRO-12): both versions of the protocol over standard output and nothing else there, the end of the process, and what does not start; `dp mcp accept`, which shows a person what they allow and asks them, and `dp mcp revoke`. */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_EXIT, program } from "../../src/cli.js";
import { listMcp } from "../../src/core/mcpAccept.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { acceptAgent, agentOf, connection, revokeAgent } from "../../src/mcp/accept.js";
import { CannotServe, type DeskOptions } from "../../src/mcp/desk.js";
import * as texts from "../../src/mcp/texts.js";
import { agentNoAccess, agentNoRole } from "../../src/server/agentAuth.js";
import { demoDir, tmpDir, writeTestUsers } from "./helpers.js";
import { allow, ARCHITECT, deskOf, GUEST, optionsOf, READER, setLlm, twoShops, vaultShop } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

const children = new Set<ChildProcess>();
afterEach(() => {
  for (const c of children) c.kill("SIGKILL");
  children.clear();
});

/** `dp` with these arguments and no terminal, until it ends. */
const dp = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { encoding: "utf-8", input: "", env: process.env });

/**
 * A module that is loaded before dp: from the moment that dp keeps standard output for the protocol, it writes there like a part of dp that
 * nobody thought of, and it holds the process open like a call that never ends.
 */
function noise(): string {
  const file = path.join(tmpDir(), "noise.mjs");
  fs.writeFileSync(
    file,
    `const was = process.stdout.write;
setInterval(() => {
  if (process.stdout.write === was) return;
  console.log("noise by console.log");
  console.info("noise by console.info");
  process.stdout.write("noise by write\\n");
}, 20);
`,
  );
  return pathToFileURL(file).href;
}

/** `dp mcp` as an AI app starts it, with what came out on each side. */
function start(args: string[], preload: string[] = []) {
  const child = spawn(process.execPath, [...["tsx", ...preload].flatMap((m) => ["--import", m]), "src/cli.ts", "mcp", ...args], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
  children.add(child);
  const said = { out: "", err: "" };
  child.stdout.on("data", (d) => (said.out += d));
  child.stderr.on("data", (d) => (said.err += d));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  /** Every line of standard output, which has to be a message of the protocol. */
  const messages = (): any[] =>
    said.out
      .split("\n")
      .slice(0, -1)
      .map((line) => JSON.parse(line));
  const send = (message: object): void => void child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const answer = async (id: number): Promise<any> => {
    await vi.waitFor(() => expect(messages().some((m) => m.id === id)).toBe(true), { timeout: 15_000, interval: 20 });
    return messages().find((m) => m.id === id);
  };
  return { child, said, ended, messages, send, answer };
}

const CLIENT = { name: "test", version: "1" };
/** The parameters that each request of the protocol of 2026-07-28 carries. */
const modern = (params: object): object => ({
  ...params,
  _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": CLIENT, "io.modelcontextprotocol/clientCapabilities": {} },
});

describe("dp mcp", () => {
  it.each(["2025-06-18", "2026-07-28"])("speaks the protocol of %s, with nothing else on standard output whatever dp writes, and ends with its input", async (era) => {
    const dir = demoDir({ withSampleDraft: true });
    allow(deskOf(dir));
    const s = start([dir, "--as", "architect"], [noise()]);
    const params = era === "2026-07-28" ? modern : (p: object) => p;
    if (era === "2026-07-28") s.send({ id: 1, method: "server/discover", params: params({}) });
    else s.send({ id: 1, method: "initialize", params: { protocolVersion: era, capabilities: {}, clientInfo: CLIENT } });
    expect((await s.answer(1)).result.instructions).toBe(texts.INSTRUCTIONS);
    if (era !== "2026-07-28") s.send({ method: "notifications/initialized" });
    s.send({ id: 2, method: "tools/call", params: params({ name: "get_plan", arguments: {} }) });
    const { result } = await s.answer(2);
    expect(result.content[0].text).toContain("Tell customers when a payment is held");
    await vi.waitFor(() => expect(s.said.err).toContain("noise by write"));
    s.child.stdin.end();
    expect(await s.ended).toEqual({ code: MCP_EXIT.done, signal: null });
    expect(s.messages().map((m) => m.id)).toEqual([1, 2]);
    for (const by of ["console.log", "console.info", "write"]) expect(s.said.err).toContain(`noise by ${by}`);
  });

  it.each(["SIGINT", "SIGTERM"] as const)("ends on %s, also while something runs", async (signal) => {
    const s = start([demoDir()], [noise()]);
    s.send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: CLIENT } });
    await s.answer(1);
    s.child.kill(signal);
    expect(await s.ended).toEqual({ code: MCP_EXIT.done, signal: null });
  });

  it("starts without an OK, because an AI app shows only that a server failed, and its tools say what is missing", async () => {
    const dir = demoDir();
    const s = start([dir]);
    s.send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: CLIENT } });
    s.send({ method: "notifications/initialized" });
    s.send({ id: 2, method: "tools/call", params: { name: "check", arguments: {} } });
    expect((await s.answer(2)).result).toMatchObject({ isError: true, content: [{ text: texts.noOk(`dp mcp accept ${dir}`) }] });
    s.child.stdin.end();
    expect((await s.ended).code).toBe(MCP_EXIT.done);
  });

  it("does not start for what no later change can heal: one line on standard error, exit code 1, and nothing made", () => {
    const empty = tmpDir();
    const [one, hub] = [shop().root, twoShops()];
    const cases: [string[], string][] = [
      [[empty], texts.noModel(empty)],
      [[path.join(hub, "till")], texts.listedInHub(`dp mcp --hub ${fs.realpathSync(hub)}`)],
      [[one, "--as", "architect", "--user", "Ann"], texts.AS_OR_USER],
    ];
    for (const [args, why] of cases) {
      const r = dp("mcp", ...args);
      expect({ code: r.status, out: r.stdout, err: r.stderr }).toEqual({ code: MCP_EXIT.refused, out: "", err: `${why}\n` });
    }
    expect(fs.readdirSync(empty)).toEqual([]);
  });

  it("does not take a command that stands after the folder for nothing", () => {
    const r = dp("mcp", shop().root, "accept");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("too many arguments");
  });

  it("loads the MCP library only to serve", () => {
    const sources = fs.readdirSync("src", { recursive: true, encoding: "utf-8" }).filter((f) => f.endsWith(".ts"));
    const holding = (what: RegExp): string[] => sources.filter((f) => what.test(fs.readFileSync(path.join("src", f), "utf-8")));
    expect(holding(/from "(@modelcontextprotocol\/|zod)/)).toEqual([path.join("mcp", "serve.ts")]);
    expect(holding(/from "[./]*(mcp\/)?serve\.js"/)).toEqual([]);
    expect(holding(/await import\("\.\/mcp\/serve\.js"\)/)).toEqual(["cli.ts"]);
  });
});

/** What was said, and a person who gives these answers. */
function person(...answers: boolean[]) {
  const said: string[] = [];
  const warned: string[] = [];
  const asked: string[] = [];
  return {
    said: () => said.join("\n"),
    warned,
    asked,
    say: (line: string) => void said.push(line),
    warn: (line: string) => void warned.push(line),
    ask: (question: string) => {
      asked.push(question);
      return Promise.resolve(answers.shift() ?? false);
    },
  };
}
const who = (): string[] => listMcp().flatMap(({ root, entries }) => entries.map((e) => `${path.basename(root)}: ${e.who}${"name" in e ? ` ${e.name}` : ""}`));

describe("dp mcp accept", () => {
  it("needs a terminal: without one it accepts nothing, and there is no option that says yes", () => {
    const dir = shop().root;
    const r = dp("mcp", "accept", dir, "--as", "architect");
    expect({ code: r.status, out: r.stdout, err: r.stderr }).toEqual({ code: MCP_EXIT.refused, out: "", err: `${texts.NO_TERMINAL}\n` });
    expect(dp("mcp", "accept", dir, "--yes").stderr).toContain("unknown option '--yes'");
    expect(listMcp()).toEqual([]);
  });

  it("shows whom the agent acts as, what it may do and not see, the code folder and where the answers go, and then asks", async () => {
    const [dir, code] = [vaultShop(), tmpDir()];
    const p = person(true);
    expect(await acceptAgent(optionsOf(dir, { as: "guest" }, { codeRoot: code }), [], p)).toBe(true);
    const before = p.said();
    for (const what of [`Project: ${path.basename(dir)}`, dir, "the role Guest", "Access: Secret", "start a draft and change any draft", texts.NEVER, code, texts.GOES_TO_LLM, texts.NO_PROTECTION])
      expect(before).toContain(what);
    expect(p.asked).toEqual([`Let this agent use ${path.basename(dir)}?`]);
    expect(who()).toEqual([`${path.basename(dir)}: role guest`]);
  });

  it("accepts nothing without a yes", async () => {
    const dir = shop().root;
    const p = person(false);
    expect(await acceptAgent(optionsOf(dir), [], p)).toBe(false);
    expect(p.said()).toContain(texts.NOTHING_ACCEPTED);
    expect(p.said()).not.toContain("mcpServers");
    expect(listMcp()).toEqual([]);
  });

  it("does not ask when the agent has no access, and says why", async () => {
    const dir = shop().root;
    const p = person(true);
    expect(await acceptAgent(optionsOf(dir, { as: "nobody" }), [], p)).toBe(false);
    expect(p.said()).toContain(agentNoRole("nobody"));
    expect(p.asked).toEqual([]);
    expect(listMcp()).toEqual([]);
  });

  it("says that an agent without a role changes nothing, and that a person's agent changes only that person's drafts", async () => {
    const dir = shop().root;
    const reader = person(true);
    await acceptAgent(optionsOf(dir, READER), [], reader);
    expect(reader.said()).toContain("It may change nothing.");
    writeTestUsers(dir, [{ name: "Ann", role: "engineer" }]);
    const ann = person(true);
    await acceptAgent(optionsOf(dir, { user: "Ann" }), [], ann);
    expect(ann.said()).toContain("The agent acts as Ann, who has the role Engineer here.");
    expect(ann.said()).toContain("start a draft and change the drafts that this person started");
  });

  it("does not ask again for what is accepted and unchanged, and says so when it is another now", async () => {
    const dir = vaultShop();
    const o = optionsOf(dir, { as: "guest" });
    await acceptAgent(o, [], person(true));
    const again = person();
    expect(await acceptAgent(o, [], again)).toBe(true);
    expect(again.asked).toEqual([]);
    expect(again.said()).toContain("mcpServers");
    saveRoles(dir, [...presetRoles(), { ...GUEST, cannotSee: ["Access: Open"] }], null);
    const changed = person(true);
    await acceptAgent(o, [], changed);
    expect(changed.asked).toHaveLength(1);
    expect(changed.said()).toContain("what it rests on is another now");
  });

  it("accepts what it showed, not what the role is by the time of the answer", async () => {
    const dir = vaultShop();
    const p = person();
    await acceptAgent(optionsOf(dir, { as: "guest" }), [], {
      ...p,
      ask: () => {
        saveRoles(dir, [...presetRoles(), { ...GUEST, cannotSee: [] }], null);
        return Promise.resolve(true);
      },
    });
    const desk = deskOf(dir, { as: "guest" });
    expect(desk.standing(desk.places()[0]!)).toMatchObject({ ok: "changed" });
  });

  it("asks for each project of a hub that the agent can open, or for those that are named", async () => {
    const dir = twoShops();
    const o = optionsOf(dir, ARCHITECT, { hub: true });
    const all = person(false, true);
    expect(await acceptAgent(o, [], all)).toBe(true);
    expect(all.asked).toEqual(["Let this agent use The till (till)?", "Let this agent use The bank (bank)?"]);
    expect(who()).toEqual(["bank: role architect"]);
    const named = person(true);
    await acceptAgent(o, ["till"], named);
    expect(named.asked).toEqual(["Let this agent use The till (till)?"]);
    const wrong = person(true);
    expect(await acceptAgent(o, ["nope"], wrong)).toBe(false);
    expect(wrong.warned.join()).toContain('There is no project "nope" in this hub. Its projects: till, bank.');
    // What a person cannot open is not asked about.
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...hub, projects: hub.projects.map((p: object) => ({ ...p, onlyPeopleIAdd: true })) }));
    writeTestUsers(dir, [{ name: "Ann", role: "viewer" }]);
    setRole(
      usersPath(dir),
      "Ann",
      "viewer",
      "till",
      ["till", "bank"].map((id) => ({ id, roles: presetRoles() })),
    );
    const ann = person(true, true);
    await acceptAgent(optionsOf(dir, { user: "Ann" }, { hub: true }), [], ann);
    expect(ann.asked).toEqual(["Let this agent use The till (till)?"]);
    expect(ann.said()).toContain(`The bank (bank): ${agentNoAccess("Ann")}`);
  });

  it("refuses a project of a hub without --hub, with the command for it, and a folder without a model", async () => {
    const hub = twoShops();
    const p = person(true);
    expect(await acceptAgent(optionsOf(path.join(hub, "till")), [], p)).toBe(false);
    expect(p.warned).toEqual([texts.listedInHub(`dp mcp accept --hub ${fs.realpathSync(hub)} --as architect --project till`)]);
    const empty = tmpDir();
    const q = person(true);
    expect(await acceptAgent(optionsOf(empty), [], q)).toBe(false);
    expect(q.warned).toEqual([texts.noModel(empty)]);
    expect(listMcp()).toEqual([]);
  });

  it("says when LLM use is off, because the agent gets nothing then", async () => {
    const dir = shop().root;
    setLlm(dir, false);
    const p = person(true);
    await acceptAgent(optionsOf(dir), [], p);
    expect(p.said()).toContain(texts.OFF_FOR_NOW);
  });

  it("prints what an AI app needs: whole paths, and the arguments that start the same agent", async () => {
    const dir = shop().root;
    const p = person(true);
    await acceptAgent(optionsOf(dir), [], p);
    const said = p.said();
    const block = JSON.parse(said.slice(said.indexOf("{"), said.lastIndexOf("}") + 1));
    const { command, args } = block.mcpServers.designperspectives;
    expect(command).toBe(process.execPath);
    expect(args).toEqual([path.resolve("dist", "cli.js"), "mcp", dir, "--as", "architect"]);
    // A folder with a character that turns the line around is printed as its code, and is the same folder for the app.
    const odd: DeskOptions = optionsOf("/tmp/a\u202eb \u009b2J");
    expect(connection(odd)).not.toMatch(/[\u202e\u009b]/);
    expect(JSON.parse(connection(odd)).mcpServers.designperspectives.args[2]).toBe("/tmp/a\u202eb \u009b2J");
  });

  it("takes one name for the agent", () => {
    expect(agentOf({})).toEqual({ reader: true });
    expect(agentOf({ as: " architect " })).toEqual({ as: "architect" });
    expect(agentOf({ user: "Ann" })).toEqual({ user: "Ann" });
    for (const o of [{ as: "a", user: "b" }, { as: " " }, { user: "" }]) expect(() => agentOf(o)).toThrow(CannotServe);
  });
});

describe("dp mcp revoke", () => {
  it("takes every OK of a project back, also when its model is broken, and says how many", () => {
    const dir = shop().root;
    allow(deskOf(dir));
    allow(deskOf(dir, READER));
    fs.writeFileSync(path.join(dir, "architecture", "workspace.json"), "{");
    const r = dp("mcp", "revoke", dir);
    expect(r.status).toBe(MCP_EXIT.done);
    expect(r.stdout).toContain(`${dir}: took back 2 OKs.`);
    expect(listMcp()).toEqual([]);
    const p = person();
    expect(revokeAgent({ dir, hub: false }, [], p)).toBe(true);
    expect(p.said()).toContain("there was no OK to take back");
  });

  it("does it for the projects of a hub, or for one, and takes its options where they are written", () => {
    const dir = twoShops();
    allow(deskOf(dir, ARCHITECT, { hub: true }));
    const one = dp("mcp", "revoke", dir, "--hub", "--project", "till");
    expect(one.stdout).toBe("till: took back one OK. No agent gets anything here until a person accepts one again.\n");
    expect(who()).toEqual(["bank: role architect"]);
    const rest = dp("mcp", "--hub", "revoke", dir);
    expect(rest.stdout).toContain("till: there was no OK to take back.\nbank: took back one OK.");
    expect(listMcp()).toEqual([]);
  });

  it("says how to do it by the folder of a project when the hub cannot be read", () => {
    const dir = twoShops();
    allow(deskOf(dir, ARCHITECT, { hub: true }));
    fs.writeFileSync(path.join(dir, "hub.json"), "{");
    const p = person();
    expect(revokeAgent({ dir, hub: true }, [], p)).toBe(false);
    expect(p.warned.join("\n")).toContain("dp mcp revoke FOLDER");
    expect(revokeAgent({ dir: path.join(dir, "till"), hub: false }, [], p)).toBe(true);
    expect(who()).toEqual(["bank: role architect"]);
    expect(revokeAgent({ dir: tmpDir(), hub: true }, [], p)).toBe(false);
    expect(revokeAgent({ dir, hub: false }, ["till"], p)).toBe(false);
    expect(p.warned.at(-1)).toBe(texts.PROJECT_NEEDS_HUB);
  });
});

it("has the two commands below it and no others", () => {
  const mcp = program().commands.find((c) => c.name() === "mcp");
  expect(mcp?.commands.map((c) => c.name())).toEqual(["accept", "revoke"]);
});

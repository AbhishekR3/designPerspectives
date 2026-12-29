/** Whether an agent may ask through `dp mcp`, looked at before each question (Wave 36, PRO-12): the sign-in and the role, "Use an LLM", the OK of a person, and what makes it out of date; the projects of a hub; and what does not start at all. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LLM_OFF } from "../../src/assistant/settings.js";
import { keyDir } from "../../src/core/credentials.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { setRole, usersPath } from "../../src/core/users.js";
import { CannotOpen, CannotServe, Refused, serveArgs, type Desk } from "../../src/mcp/desk.js";
import * as texts from "../../src/mcp/texts.js";
import { AGENT_NEEDS_ROLE, AGENT_NEEDS_USER, agentNoAccess, agentNoRole } from "../../src/server/agentAuth.js";
import { tmpDir, writeTestUsers } from "./helpers.js";
import { allow, ARCHITECT, deskOf, GUEST, optionsOf, READER, setLlm, twoShops, vaultShop, type Log } from "./mcpFixture.js";
import { shop } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});

/** Asks for the state of a project. What it is refused with, or "ok". */
async function ask(desk: Desk, project?: string): Promise<string> {
  try {
    const state = await desk.seat(project).ask("GET /api/state");
    return state.elements.length ? "ok" : "empty";
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return e.message;
  }
}

describe("the OK of a person", () => {
  it("is needed, the refusal has the whole command, and an OK counts without a new start", async () => {
    const dir = shop().root;
    const users = path.join(tmpDir(), "a file.json");
    const desk = deskOf(dir, { as: "architect" }, { codeRoot: dir, usersFile: null });
    const refused = await ask(desk);
    expect(refused).toBe(texts.noOk(`dp mcp accept ${dir} --as architect --code-root ${dir}`));
    allow(desk);
    expect(await ask(desk)).toBe("ok");
    // The options that say whose agent it is are all there, as words for a shell.
    writeTestUsers(dir, [{ name: "Ann", role: "architect" }], users);
    expect(await ask(deskOf(dir, { user: "Ann" }, { usersFile: users }))).toBe(texts.noOk(`dp mcp accept ${dir} --user Ann --users '${users}'`));
  });

  it("for one identity serves no other", async () => {
    const dir = shop().root;
    allow(deskOf(dir, ARCHITECT));
    expect(await ask(deskOf(dir, ARCHITECT))).toBe("ok");
    expect(await ask(deskOf(dir, { as: "viewer" }))).toBe(texts.noOk(`dp mcp accept ${dir} --as viewer`));
    expect(await ask(deskOf(dir, READER))).toBe(texts.noOk(`dp mcp accept ${dir}`));
    allow(deskOf(dir, READER));
    expect(await ask(deskOf(dir, READER))).toBe("ok");
    expect(await ask(deskOf(dir, { as: "viewer" }))).toBe(texts.noOk(`dp mcp accept ${dir} --as viewer`));
  });

  it("no longer holds when the role may do or see something else, while the server runs", async () => {
    const dir = vaultShop();
    const desk = allow(deskOf(dir, { as: "guest" }));
    expect(await ask(desk)).toBe("ok");
    const changed = texts.okChanged(`dp mcp accept ${dir} --as guest`);
    saveRoles(dir, [...presetRoles(), { ...GUEST, cannotSee: ["Access: Open"] }], null);
    expect(await ask(desk)).toBe(changed);
    saveRoles(dir, [...presetRoles(), GUEST], null);
    expect(await ask(desk)).toBe("ok");
    saveRoles(dir, [...presetRoles(), { ...GUEST, permissions: ["open"] }], null);
    expect(await ask(desk)).toBe(changed);
  });

  it("no longer holds when the code folder leads to another place, while the server runs", async () => {
    const [dir, a, b, links] = [shop().root, tmpDir(), tmpDir(), tmpDir()];
    const link = path.join(links, "code");
    fs.symlinkSync(a, link);
    const desk = allow(deskOf(dir, ARCHITECT, { codeRoot: link }));
    expect(await ask(desk)).toBe("ok");
    fs.rmSync(link);
    fs.symlinkSync(b, link);
    expect(await ask(desk)).toBe(texts.okChanged(`dp mcp accept ${dir} --as architect --code-root ${link}`));
  });

  it("is looked at before each question of a call, not only at its start", async () => {
    const dir = shop().root;
    const seat = allow(deskOf(dir)).seat(undefined);
    await seat.ask("GET /api/state");
    fs.rmSync(path.join(keyDir(), "mcp-accepted.json"));
    await expect(seat.ask("GET /api/findings")).rejects.toThrow(texts.noOk(`dp mcp accept ${dir} --as architect`));
  });

  it("does not count when the record of it cannot be read, and the refusal names no folder", async () => {
    const dir = shop().root;
    const desk = allow(deskOf(dir));
    fs.writeFileSync(path.join(keyDir(), "mcp-accepted.json"), "{");
    const refused = await ask(desk);
    expect(refused).toContain("dp mcp accept");
    expect(refused).not.toContain(keyDir());
  });
});

describe("who the agent is, and the switch for LLMs", () => {
  it("refuses a role that is not there, and an agent without a role as soon as a role cannot see something, in dp's own words", async () => {
    const dir = shop().root;
    expect(await ask(deskOf(dir, { as: "nobody" }))).toBe(agentNoRole("nobody"));
    const reader = allow(deskOf(dir, READER));
    expect(await ask(reader)).toBe("ok");
    saveRoles(dir, [...presetRoles(), GUEST], null);
    expect(await ask(reader)).toBe(AGENT_NEEDS_ROLE);
    expect(await ask(allow(deskOf(dir, ARCHITECT)))).toBe("ok");
  });

  it("refuses everything while Use an LLM is off, also when it is switched off after an answer", async () => {
    const dir = shop().root;
    const desk = allow(deskOf(dir));
    expect(await ask(desk)).toBe("ok");
    setLlm(dir, false);
    expect(await ask(desk)).toBe(texts.LLM_IS_OFF);
    expect(texts.LLM_IS_OFF).toContain(LLM_OFF);
    setLlm(dir, true);
    expect(await ask(desk)).toBe("ok");
    fs.writeFileSync(path.join(dir, ".dp", "bmo.json"), "{");
    expect(await ask(desk)).toBe(texts.NO_LLM_SETTINGS);
  });

  it("says first who is refused, then that LLMs are off, and then that there is no OK", async () => {
    const dir = shop().root;
    setLlm(dir, false);
    const desk = deskOf(dir);
    expect(await ask(desk)).toBe(texts.LLM_IS_OFF);
    writeTestUsers(dir, [{ name: "Ann", role: "architect" }]);
    expect(await ask(desk)).toBe(AGENT_NEEDS_USER);
    fs.rmSync(usersPath(dir));
    setLlm(dir, true);
  });

  it("asks for the OK when nothing else is in the way", async () => {
    const dir = shop().root;
    setLlm(dir, true);
    const desk = deskOf(dir);
    expect(await ask(desk)).toBe(texts.noOk(`dp mcp accept ${dir} --as architect`));
  });
});

describe("what does not start", () => {
  const why = (make: () => unknown): string => {
    try {
      make();
    } catch (e) {
      if (e instanceof CannotServe) return e.message;
      throw e;
    }
    return "started";
  };

  it("is a folder without a model, and nothing is made in it", () => {
    const dir = tmpDir();
    expect(why(() => deskOf(dir))).toBe(texts.noModel(dir));
    expect(why(() => deskOf(dir, ARCHITECT, { hub: true }))).toBe(texts.noHub(dir));
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("is a project of a hub without --hub, and the message has the command for the hub", () => {
    const hub = twoShops();
    const real = fs.realpathSync(hub);
    expect(why(() => deskOf(path.join(hub, "till")))).toBe(texts.listedInHub(`dp mcp --hub ${real} --as architect`));
    expect(why(() => deskOf(hub))).toBe(texts.isHub(`dp mcp --hub ${hub} --as architect`));
    expect(why(() => deskOf(hub, ARCHITECT, { hub: true }))).toBe("started");
  });

  it("is a code folder for a hub", () => {
    expect(why(() => deskOf(twoShops(), ARCHITECT, { hub: true, codeRoot: tmpDir() }))).toBe(texts.NO_CODE_ROOT_IN_HUB);
  });
});

describe("a project that changes while the server runs", () => {
  it("is refused as soon as a hub lists it, and when a hub.json above it cannot be read", async () => {
    const above = fs.realpathSync(tmpDir());
    const dir = path.join(above, "till");
    fs.cpSync(shop().root, dir, { recursive: true });
    const desk = allow(deskOf(dir));
    expect(await ask(desk)).toBe("ok");
    fs.writeFileSync(path.join(above, "hub.json"), "{");
    expect(await ask(desk)).toBe(texts.HUB_UNREAD);
    fs.writeFileSync(path.join(above, "hub.json"), JSON.stringify({ version: 1, projects: [{ id: "till", path: "till" }] }));
    expect(await ask(desk)).toBe(texts.inHubNow(`dp mcp --hub ${above} --as architect`));
  });

  it("that dp cannot open is refused with no folder and nothing of the file, and works when it is put right", async () => {
    const dir = shop().root;
    allow(deskOf(dir));
    const file = path.join(dir, "architecture", "workspace.json");
    const was = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, `{"model": SecretVault`);
    const desk = deskOf(dir);
    expect(() => desk.seat(undefined)).toThrow(CannotOpen);
    expect(await ask(desk)).toBe(texts.CANNOT_OPEN);
    fs.writeFileSync(file, was);
    expect(await ask(desk)).toBe("ok");
  });

  it("whose files are gone gives an answer that names no folder", async () => {
    const dir = shop().root;
    const desk = allow(deskOf(dir));
    expect(await ask(desk)).toBe("ok");
    fs.rmSync(path.join(dir, "architecture"), { recursive: true });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = await ask(desk);
    vi.restoreAllMocks();
    expect(refused).not.toBe("ok");
    expect(refused).not.toContain(dir);
  });
});

describe("the projects of a hub", () => {
  const inHub = (dir: string, agent = ARCHITECT, log?: Log): Desk => deskOf(dir, agent, { hub: true }, log);

  it("need an OK each, and with one that has it nobody has to say which", async () => {
    const dir = twoShops();
    const desk = inHub(dir);
    expect(await ask(desk)).toBe(texts.noOkInHub(2, `dp mcp accept --hub ${dir} --as architect`));
    allow(desk, "till");
    expect(await ask(desk)).toBe("ok");
    expect(await ask(desk, "till")).toBe("ok");
    expect(await ask(desk, "bank")).toBe(texts.noOk(`dp mcp accept --hub ${dir} --as architect --project bank`));
  });

  it("are listed when there are more, only those with an OK, and how many others the agent could open", async () => {
    const dir = twoShops();
    fs.cpSync(shop().root, path.join(dir, "third"), { recursive: true });
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...hub, projects: [...hub.projects, { id: "third", path: "third", name: "The third" }] }));
    const desk = allow(inHub(dir), "till", "bank");
    const which = await ask(desk);
    expect(which).toContain(texts.WHICH_PROJECT);
    expect(which).toContain("till: The till\nbank: The bank\n");
    expect(which).toContain(texts.moreInHub(1, `dp mcp accept --hub ${dir} --as architect`));
    expect(which).not.toContain("third");
    expect(await ask(desk, "nope")).toContain(texts.noProject("nope"));
  });

  it("that a person cannot open are never named to their agent, and read as if they were not there", async () => {
    const dir = twoShops();
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...hub, projects: hub.projects.map((p: object) => ({ ...p, onlyPeopleIAdd: true })) }));
    writeTestUsers(dir, [{ name: "Ann", role: "viewer" }]);
    const ids = ["till", "bank"].map((id) => ({ id, roles: presetRoles() }));
    setRole(usersPath(dir), "Ann", "viewer", "till", ids);
    const desk = inHub(dir, { user: "Ann" });
    expect(await ask(desk)).toBe(texts.noOkInHub(1, `dp mcp accept --hub ${dir} --user Ann`));
    allow(desk);
    expect(await ask(desk)).toBe("ok");
    const [closed, none] = [await ask(desk, "bank"), await ask(desk, "nope")];
    expect(closed.replaceAll("bank", "nope")).toBe(none);
    expect(none).not.toContain("bank");
    // Their agent gets what they get from now on, with an OK of its own, and loses it with them.
    setRole(usersPath(dir), "Ann", "viewer", "bank", ids);
    expect(await ask(desk, "bank")).toBe(texts.noOk(`dp mcp accept --hub ${dir} --user Ann --project bank`));
    allow(desk);
    // Nor is there a word in the list of projects that there are more than theirs.
    fs.cpSync(shop().root, path.join(dir, "third"), { recursive: true });
    const now = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...now, projects: [...now.projects, { id: "third", path: "third", onlyPeopleIAdd: true }] }));
    const which = await ask(desk);
    expect(which).toContain(texts.WHICH_PROJECT);
    expect(which).toMatch(/bank: The bank\n```$/);
    setRole(usersPath(dir), "Ann", "none", "till", ids);
    expect(await ask(desk, "till")).toContain(texts.noProject("till"));
    expect(agentNoAccess("Ann")).toContain("Ann");
  });

  it("go by the BMO settings of the hub", async () => {
    const dir = twoShops();
    const desk = allow(inHub(dir));
    setLlm(path.join(dir, "till"), false);
    expect(await ask(desk, "till")).toBe("ok");
    setLlm(dir, false);
    expect(await ask(desk, "till")).toBe(texts.LLM_IS_OFF);
    expect(await ask(desk)).toBe(texts.LLM_IS_OFF);
  });

  it("lose their OK when hub.json gives them another code folder", async () => {
    const dir = twoShops();
    const desk = allow(inHub(dir));
    expect(await ask(desk, "till")).toBe("ok");
    fs.mkdirSync(path.join(dir, "code"));
    const file = path.join(dir, "hub.json");
    const hub = JSON.parse(fs.readFileSync(file, "utf-8"));
    hub.projects[0].codeRoot = "code";
    fs.writeFileSync(file, JSON.stringify(hub));
    expect(await ask(desk, "till")).toBe(texts.okChanged(`dp mcp accept --hub ${dir} --as architect --project till`));
    expect(await ask(desk, "bank")).toBe("ok");
  });
});

it("starts from any folder with the arguments that it prints", () => {
  const cwd = process.cwd();
  expect(serveArgs(optionsOf(".", ARCHITECT, { usersFile: "people.json", codeRoot: "code" }))).toEqual([
    cwd,
    "--as",
    "architect",
    "--users",
    path.join(cwd, "people.json"),
    "--code-root",
    path.join(cwd, "code"),
  ]);
  expect(serveArgs(optionsOf(".", { user: "Ann" }, { hub: true }))).toEqual(["--hub", cwd, "--user", "Ann"]);
  expect(serveArgs(optionsOf(cwd, READER))).toEqual([cwd]);
  expect(texts.commandLine(["dp", "it's here", ""])).toBe(`dp 'it'\\''s here' ''`);
});

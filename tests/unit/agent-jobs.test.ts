/** Whole jobs of a coding agent through `dp mcp` as a process, in raw lines and in each version of the protocol (Wave 36, PRO-12): it lists, proposes, reads, checks and changes, the right to do so ends while it runs and comes back, and whatever it or a broken file sends it gets a sentence, with nothing on standard output but the protocol. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveRoles } from "../../src/core/roles.js";
import { usersPath } from "../../src/core/users.js";
import * as texts from "../../src/mcp/texts.js";
import { AGENT_NEEDS_USER, AGENT_ROLES_BROKEN, AGENT_ROLES_PENDING, agentNoRole } from "../../src/server/agentAuth.js";
import { ERAS, talkTo, versionIn, type Era } from "./agentProcessFixture.js";
import { change, element, filesOf, line, mainOf, place, remove, ROLES, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir, writeTestUsers } from "./helpers.js";
import { allow, deskOf, EACH_TOOL, endChildren, modern, setLlm, split } from "./mcpFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});
afterEach(endChildren);

const AS = { as: "writer" };
const LEDGER: Ops = [element("container", "Ledger", "shop", { ref: "$ledger", description: "Keeps the books" }), line("api", "$ledger", "Books orders in")];

/** The shop with a person at it, and `dp mcp` for an agent that a person allowed. `tools`: each tool with a call that dp would do; the last one writes. */
async function atWork(era: Era = "2025-06-18") {
  const at = place();
  allow(deskOf(at.dir, AS));
  const t = await talkTo([at.dir, "--as", AS.as], era);
  const tools: [string, object][] = [...EACH_TOOL, ["propose_draft", { title: "One more", operations: [change("web", { owner: "Team Z" })] }]];
  return { ...at, t, tools, command: `dp mcp accept ${at.dir} --as ${AS.as}` };
}
type Work = Awaited<ReturnType<typeof atWork>>;

/** Every tool refuses with exactly this, and nothing in the project is another than before. */
async function refusesAll({ dir, t, tools }: Work, why: string, about: string): Promise<void> {
  const before = filesOf(dir);
  for (const [name, args] of tools) expect(await t.call(name, args), `${about}: ${name}`).toEqual({ text: why, isError: true });
  expect(filesOf(dir), about).toEqual(before);
}
/** The four tools that read work, without a new start. */
async function reads({ dir, t }: Work, about: string): Promise<void> {
  const before = filesOf(dir);
  for (const [name, args] of EACH_TOOL) {
    const { text, isError } = await t.call(name, args);
    expect(isError, `${about}: ${name}: ${text}`).toBe(false);
  }
  expect(filesOf(dir), about).toEqual(before);
}

describe.each(ERAS)("an agent at work, in the protocol of %s", (era) => {
  it("lists the drafts, proposes one, reads its plan, checks it and changes it with its version, and an old version changes nothing", async () => {
    const w = await atWork(era);
    const { dir, t, person } = w;
    const main = mainOf(dir);
    expect((await t.ask("tools/list")).result.tools.map((x: { name: string }) => x.name)).toEqual(Object.keys(texts.TOOLS));
    expect(await t.call("get_plan")).toEqual({ text: texts.NO_DRAFTS, isError: false });
    expect((await t.call("search", { query: "orders" })).text).toContain("orders");
    expect(filesOf(dir)).toEqual(main);

    const made = await t.call("propose_draft", { title: "Keep the books", description: "As the shop grows", operations: LEDGER });
    expect(made.isError, made.text).toBe(false);
    const listed = await t.call("get_plan");
    expect(split(listed.text).inside).toContain("keep-the-books (Keep the books)");
    const plan = await t.call("get_plan", { draft: "Keep the books" });
    expect(plan.text).toContain('Build the container "Ledger"');
    expect(versionIn(plan.text)).toBe(versionIn(made.text));
    const checked = await t.call("check", { draft: "keep-the-books" });
    expect(checked.isError, checked.text).toBe(false);

    const old = versionIn(plan.text);
    const more = await t.call("propose_draft", { draft: "keep-the-books", version: old, operations: [change("ledger", { owner: "Team A" }), remove("api--ledger")] });
    expect(more.isError, more.text).toBe(false);
    expect(versionIn(more.text)).not.toBe(old);

    const before = filesOf(dir);
    const late = await t.call("propose_draft", { draft: "keep-the-books", version: old, operations: [change("ledger", { owner: "Team B" })] });
    expect(late.isError).toBe(true);
    expect(split(late.text).outside).toContain(texts.MOVED_ON);
    expect(filesOf(dir)).toEqual(before);

    // What a person finds: the draft as the agent was told it is, with the word of the agent and all it did in a row as one run, and the main model untouched.
    expect(await versionOf(person, "keep-the-books")).toBe(versionIn(more.text));
    expect((await ok(person.get("/api/state"))).drafts).toMatchObject([{ id: "keep-the-books", title: "Keep the books", agent: { by: "The writer" } }]);
    const look = await ok(person.get("/api/drafts/keep-the-books/agent-changes"));
    expect(look.runs).toMatchObject([{ run: 1, usable: true, made: true, by: "The writer" }]);
    expect([look.version, look.changedSince]).toEqual([versionIn(more.text), false]);
    expect(look.rows).toMatchObject([{ key: "el:ledger", state: "there" }]);
    expect(mainOf(dir)).toEqual(main);
    expect([t.junk(), t.said.err]).toEqual([[], ""]);
  });

  it("gets a sentence that says what to do as soon as it may no longer work here, writes nothing, and works again when it may", { timeout: 60_000 }, async () => {
    const w = await atWork(era);
    const { dir, t, command } = w;
    const made = await t.call("propose_draft", { title: "Keep the books", operations: LEDGER });
    expect(made.isError, made.text).toBe(false);
    // With a draft and its version of now, so that nothing but the right to do it is missing.
    w.tools.push(["propose_draft", { draft: "keep-the-books", version: versionIn(made.text), operations: [change("web", { owner: "Team Z" })] }]);
    await reads(w, "before");

    // A person takes the OK back in a terminal.
    const revoked = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "mcp", "revoke", dir], { encoding: "utf-8", env: process.env });
    expect(revoked.status, revoked.stderr).toBe(0);
    await refusesAll(w, texts.noOk(command), "revoked");
    allow(deskOf(dir, AS));
    await reads(w, "allowed again");

    setLlm(dir, false);
    await refusesAll(w, texts.LLM_IS_OFF, "LLM use off");
    setLlm(dir, true);
    await reads(w, "LLM use on");

    // The role may do more, or less: a person looks at it again. With the definition of before the OK holds again.
    const writer = ROLES.find((r) => r.id === AS.as)!;
    const others = ROLES.filter((r) => r !== writer);
    for (const permissions of [[...writer.permissions, "draft.apply" as const], ["open" as const]]) {
      saveRoles(dir, [...others, { ...writer, permissions }], null);
      await refusesAll(w, texts.okChanged(command), `role with ${permissions}`);
    }
    saveRoles(dir, [...others, { ...writer, cannotSee: ["Access: Secret"] }], null);
    await refusesAll(w, texts.okChanged(command), "role with a list");
    saveRoles(dir, others, null);
    await refusesAll(w, agentNoRole(AS.as), "role gone");
    saveRoles(dir, ROLES, null);
    await reads(w, "role as before");

    // A pull brings roles that nobody accepted here, or a file that is none.
    const file = path.join(dir, "architecture", "roles.json");
    const roles = fs.readFileSync(file, "utf-8");
    fs.writeFileSync(file, roles.replace("The writer", "The author"));
    await refusesAll(w, AGENT_ROLES_PENDING, "roles that came with a pull");
    fs.writeFileSync(file, `<<<<<<< HEAD\n${roles}`);
    await refusesAll(w, AGENT_ROLES_BROKEN, "roles with a conflict");
    fs.writeFileSync(file, roles);

    const goes = await t.call(...(w.tools.at(-1)! as [string, object]));
    expect(goes.isError, goes.text).toBe(false);

    // Sign-in is switched on: whoever could choose a role could choose any. It does not go off again while dp runs, for an agent either.
    writeTestUsers(dir, [{ name: "ann", role: "every" }]);
    await refusesAll(w, AGENT_NEEDS_USER, "sign-in on");
    fs.rmSync(usersPath(dir));
    await refusesAll(w, AGENT_NEEDS_USER, "the users file is gone");
    expect(t.junk()).toEqual([]);
  });

  it("gets an answer to odd input, or none where nothing was asked, and works on: nothing is written, and nothing else is on standard output", { timeout: 60_000 }, async () => {
    const { dir, t } = await atWork(era);
    const params = era === "2026-07-28" ? modern : (p: object): object => p;
    const call = (id: unknown, name: unknown, args?: unknown): string => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: params({ name, arguments: args }) });
    const huge = "x".repeat(6_000_000);
    const before = filesOf(dir);
    const ZED = [element("person", "Zed")];

    // Lines that ask nothing, so nobody waits for an answer.
    const silent: (string | Buffer)[] = [
      "this is no message",
      '{"jsonrpc":"2.0","id":',
      "",
      "\r",
      "   ",
      Buffer.from([0xff, 0xfe, 0x00, 0x01, 0x80]),
      "null",
      "42",
      "[]",
      "{}",
      huge,
      JSON.stringify({ jsonrpc: "2.0", id: 700, result: {} }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/unheard", params: params({}) }),
      // A change that is sent as a word in passing, with no ID to answer to, is none.
      JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: params({ name: "propose_draft", arguments: { title: "Quiet", operations: ZED } }) }),
      JSON.stringify([JSON.parse(call(701, "propose_draft", { title: "In a list", operations: ZED }))]),
    ];
    for (const l of silent) t.child.stdin.write(Buffer.concat([Buffer.from(l), Buffer.from("\n")]));
    const said = t.messages().length;
    expect((await t.call("get_plan")).text).toBe(texts.NO_DRAFTS);
    expect(t.messages()).toHaveLength(said + 1);

    // Lines that ask for something that dp does not do. Each gets an answer with its own ID.
    const deep = call(817, "propose_draft", { title: "Deep", operations: [] }).replace('"operations":[]', `"operations":${"[".repeat(50_000)}${"]".repeat(50_000)}`);
    const odd: [string, RegExp][] = [
      [JSON.stringify({ jsonrpc: "2.0", id: 800, method: "resources/list", params: params({}) }), /Method not found/],
      [JSON.stringify({ jsonrpc: "2.0", id: 801, method: "__proto__", params: params({}) }), /Method not found/],
      [call(802, "apply_draft", { draft: "x" }), /Tool apply_draft not found/],
      [call(803, "constructor", {}), /Tool constructor/],
      [call(804, "__proto__", {}), /Tool __proto__/],
      [call(805, 5, {}), /./],
      [call(806, "search", "orders"), /./],
      [call(807, "search", ["orders"]), /./],
      [call(808, "search"), /query/],
      [call(809, "search", { query: 5, limit: "all" }), /query.*limit/],
      [call(810, "search", { query: huge }), /query/],
      [call(811, "get_plan", { draft: { id: "x" } }), /draft/],
      [call(812, "get_context", { id: ["payments"] }), /id/],
      [call(813, "propose_draft", { title: "Words", operations: "remove everything" }), /operations/],
      [call(814, "propose_draft", { title: ["Several"], operations: ZED }), /title/],
      [call(815, "propose_draft", { title: "Large", operations: [element("person", "Zed", undefined, { description: huge })] }), /too large/],
      [call(816, "propose_draft", { title: "Odd", operations: [{ ...ZED[0], ["__proto__x"]: 1 }, null] }), /Operation 1/],
      [deep, /./],
      [call("a word", "search", { query: "" }), /./],
    ];
    for (const [l, says] of odd) {
      const about = l.slice(0, 160);
      t.child.stdin.write(`${l}\r\n`);
      const { id } = JSON.parse(l === deep ? '{"id":817}' : l);
      const m = await t.answer(id);
      const text: string = m.error?.message ?? m.result.content[0].text;
      expect(m.error !== undefined || m.result.isError === true, `${about}: ${text}`).toBe(true);
      expect(text, about).toMatch(says);
      expect(text.length, about).toBeLessThan(2_000);
      expect(text, about).not.toContain(dir);
    }
    expect((await t.call("get_plan")).text).toBe(texts.NO_DRAFTS);
    expect(filesOf(dir)).toEqual(before);
    expect(t.junk()).toEqual([]);
  });
});

it("a model that dP cannot read gets every tool refused with what a person has to put right, at the start and while an agent is at work, and then all of them work again", async () => {
  const at = place();
  allow(deskOf(at.dir, AS));
  const made = await ok(at.person.post("/api/drafts", { title: "Books", operations: LEDGER }));
  const file = (...names: string[]): string => path.join(at.dir, "architecture", ...names);
  const [model, sidecar, draft] = [file("workspace.json"), file("designperspectives.json"), file("drafts", "books", "workspace.json")];
  const good = new Map([model, sidecar, draft].map((f) => [f, fs.readFileSync(f, "utf-8")]));
  const conflict = `<<<<<<< HEAD\n${good.get(model)}`;

  // It starts all the same, because an AI app shows only that a server failed.
  fs.writeFileSync(model, conflict);
  const t = await talkTo([at.dir, "--as", AS.as]);
  const inDraft: [string, object][] = [
    ["get_plan", { draft: "books" }],
    ["get_context", { draft: "books", id: "ledger" }],
    ["check", { draft: "books" }],
    ["propose_draft", { draft: "books", version: made.version, operations: [change("web", { owner: "Team Z" })] }],
  ];
  const all: [string, object][] = [...EACH_TOOL, ...inDraft, ["propose_draft", { title: "One more", operations: [change("web", { owner: "Team Z" })] }]];
  const refused = async (calls: typeof all, says: (text: string) => void): Promise<void> => {
    const before = filesOf(at.dir);
    for (const [name, args] of calls) {
      const { text, isError } = await t.call(name, args);
      expect(isError, `${name}: ${text}`).toBe(true);
      expect(text).not.toContain(at.dir);
      says(text);
    }
    expect(filesOf(at.dir)).toEqual(before);
  };
  await refused(all, (text) => expect(text).toBe(texts.CANNOT_OPEN));
  expect(t.said.err).toContain("architecture/workspace.json: it has git conflicts, the first at line 1");
  const works = async (about: string): Promise<void> => {
    for (const [name, args] of [...EACH_TOOL, ...inDraft.slice(0, 3)]) expect(await t.call(name, args), `${name} after ${about}`).toMatchObject({ isError: false });
  };
  fs.writeFileSync(model, good.get(model)!);
  await works("the start");

  for (const [bad, wrong, calls, why] of [
    [model, conflict, all, "architecture/workspace.json: it has git conflicts, the first at line 1"],
    [model, good.get(model)!.slice(0, 2_000), all, "architecture/workspace.json: it is not valid JSON (line "],
    [sidecar, "{", all, "architecture/designperspectives.json: it is not valid JSON (line 1, column 2)"],
    [draft, "[]", inDraft, "architecture/drafts/books/workspace.json: A workspace must be a JSON object"],
  ] as const) {
    fs.writeFileSync(bad, wrong);
    await refused([...calls], (text) => expect(split(text).inside).toContain(`dP cannot read ${why}`));
    if (bad === draft) expect((await t.call("search", { query: "the" })).isError).toBe(false); // the others do not need it
    fs.writeFileSync(bad, good.get(bad)!);
    await works(why);
  }
  const goes = await t.call(...inDraft[3]!);
  expect(goes.isError, goes.text).toBe(false);
  expect(t.junk()).toEqual([]);
});

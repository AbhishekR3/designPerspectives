/** `dp mcp --hub` as a process beside the hub that people work in (Wave 36, PRO-12): only the project that a person allowed answers, and the OK does not go over to another project that comes into its folder. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as texts from "../../src/mcp/texts.js";
import { copyDemoHub, createHubApp, initHub } from "../../src/server/hub.js";
import { talkTo } from "./agentProcessFixture.js";
import { element, filesOf } from "./agentDraftFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";
import { allow, connect, deskOf, EACH_TOOL, endChildren, split, twoShops } from "./mcpFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});
afterEach(endChildren);

const AS = { as: "architect" };
const PROPOSAL = { title: "Books", operations: [element("person", "Auditor")] };

/** A hub with the shops `till` and `bank`, a person at its page, and an agent as a process that may use the till only. */
async function atHub() {
  const hub = twoShops();
  const desk = deskOf(hub, AS, { hub: true });
  allow(desk, "till");
  const t = await talkTo(["--hub", hub, "--as", AS.as]);
  const person = new Client("", {}, createHubApp(hub).app);
  const root = (id: string): string => path.join(hub, id);
  return { hub, desk, t, person, root, needsOk: (id: string) => ({ text: texts.noOk(`dp mcp accept --hub ${hub} --as ${AS.as} --project ${id}`), isError: true }) };
}
type AtHub = Awaited<ReturnType<typeof atHub>>;

/** Every tool, asked about `project`, says that nobody allowed it there and how to, and nothing in it is another than before. */
async function needsOk({ t, root, needsOk: refusal }: AtHub, project: string, about: string): Promise<void> {
  const before = filesOf(root(project));
  for (const [name, args] of [...EACH_TOOL, ["propose_draft", PROPOSAL] as const]) expect(await t.call(name, { ...args, project }), `${about}: ${name}`).toEqual(refusal(project));
  expect(filesOf(root(project)), about).toEqual(before);
}
async function works({ t }: AtHub, project: string, about: string): Promise<void> {
  for (const [name, args] of EACH_TOOL) expect(await t.call(name, { ...args, project }), `${about}: ${name}`).toMatchObject({ isError: false });
}

/** A person takes a project off the list, with its files or without them. */
async function remove({ person }: AtHub, id: string, deleteFiles: boolean): Promise<void> {
  const { paths, refused } = await ok(person.get(`/api/hub/projects/${id}/removal`));
  expect(refused).toBeNull();
  await ok(person.req("DELETE", `/api/hub/projects/${id}`, deleteFiles ? { deleteFiles, paths } : {}));
}

it("the project that nobody allowed says how to, and a proposal without a project goes to the one that is", async () => {
  const at = await atHub();
  await works(at, "till", "allowed");
  await needsOk(at, "bank", "not allowed");
  const bank = filesOf(at.root("bank"));
  const made = await at.t.call("propose_draft", PROPOSAL);
  expect(made.isError, made.text).toBe(false);
  expect([fs.existsSync(path.join(at.root("till"), "architecture", "drafts", "books")), filesOf(at.root("bank"))]).toEqual([true, bank]);

  allow(at.desk, "bank");
  await works(at, "bank", "allowed as well");
  const which = await at.t.call("propose_draft", { ...PROPOSAL, title: "More" });
  expect([which.isError, which.text.startsWith(texts.WHICH_PROJECT), split(which.text).inside]).toEqual([true, true, expect.stringMatching(/till.*\n.*bank/)]);
  expect(at.t.junk()).toEqual([]);
});

it("a project that is removed with its files leaves no OK behind: not for a new one in its folder, whatever it is made from and called, while the agent goes on running", async () => {
  const at = await atHub();
  const { t, person, root } = at;
  const add = (id: string, more: object = {}): Promise<unknown> => ok(person.post("/api/hub/projects", { id, name: id, path: "till", ...more }));
  const gone = async (id: string, about: string): Promise<void> => {
    const { text, isError } = await t.call("get_plan", { project: id });
    expect([isError, text], about).toEqual([true, texts.NO_SUCH_PROJECT]);
  };
  await works(at, "till", "at first");

  await remove(at, "till", true);
  expect(fs.existsSync(path.join(root("till"), "architecture"))).toBe(false);
  await gone("till", "removed");
  await add("till");
  await needsOk(at, "till", "a new empty one");

  // The same for a copy of another project, whose roles are the same, so that nothing but the folder's history tells them apart.
  for (const id of ["till", "copied"]) {
    allow(at.desk, "till");
    await works(at, "till", "allowed again");
    await remove(at, "till", true);
    await add(id, { template: "copy", from: "bank" });
    if (id !== "till") {
      const { text } = await t.call("get_plan", { project: id });
      expect(text).toBe(at.needsOk(id).text);
      await remove(at, id, true);
      break;
    }
    await needsOk(at, "till", "a copy");
  }
  expect(t.junk()).toEqual([]);
});

it("a project that only leaves the list and comes back keeps its OK, and one that dP makes where its files were deleted by hand does not", async () => {
  const at = await atHub();
  await remove(at, "till", false);
  expect((await at.t.call("get_plan", { project: "till" })).text).toBe(texts.NO_SUCH_PROJECT);
  await ok(at.person.post("/api/hub/projects", { id: "till", name: "The till", path: "till", adopt: true }));
  await works(at, "till", "back again");

  for (const more of [{}, { template: "copy", from: "bank" }, { template: "demo" }]) {
    allow(at.desk, "till");
    await works(at, "till", "allowed");
    await remove(at, "till", false);
    for (const gone of ["architecture", ".dp"]) fs.rmSync(path.join(at.root("till"), gone), { recursive: true, force: true });
    await ok(at.person.post("/api/hub/projects", { id: "till", name: "The till", path: "till", ...more }));
    await needsOk(at, "till", JSON.stringify(more));
  }
  expect(at.t.junk()).toEqual([]);
});

it("a demo hub that dP makes again where one was deleted by hand does not keep the OK for its projects", async () => {
  const hub = path.join(tmpDir(), "hub");
  const make = (): string => initHub(hub, { demo: true, copyDemo: copyDemoHub });
  make();
  const desk = (): ReturnType<typeof deskOf> => deskOf(hub, AS, { hub: true });
  const ask = async (): Promise<unknown> => {
    const { call, close } = connect(desk());
    const { text, isError } = await call("get_plan", { project: "payments" });
    await close();
    return isError ? text : "it answers";
  };
  const refusal = texts.noOk(`dp mcp accept --hub ${hub} --as ${AS.as} --project payments`);
  expect(await ask()).toBe(refusal);
  allow(desk(), "payments");
  expect(await ask()).toBe("it answers");

  fs.rmSync(hub, { recursive: true });
  make();
  expect(await ask()).toBe(refusal);
});

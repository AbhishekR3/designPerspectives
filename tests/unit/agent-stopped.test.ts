/** `dp mcp` stopped by the system (SIGKILL) at each of its writes while it holds the lock and changes a draft (Wave 36, DRF-03): the next save of anybody works at once, a draft is as before or as after, and its mark and the copies agree with it. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCK_FILE, LOCK_FOLDER, LOCK_LEFT_MS } from "../../src/core/modelLock.js";
import { killedAt, talkTo } from "./agentProcessFixture.js";
import { change, element, filesOf, mainOf, newDraft, place, remove, ROLES, send, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir } from "./helpers.js";
import { allow, deskOf, endChildren } from "./mcpFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});
afterEach(endChildren);

const LIST: Ops = [element("container", "Ledger", "shop", { owner: "Team A" }), remove("payments"), change("web", { description: "Nicer" })];
const AS = { as: "every" };

/** The shop with nothing hidden from anybody, where a person drew "payments" in a colour of its own, and a draft that a person changed. */
async function world() {
  const at = place(
    undefined,
    [],
    ROLES.filter((r) => !r.cannotSee.length),
  );
  await ok(at.person.put("/api/styles/payments", { fill: "#112233" }));
  const id = await newDraft(at.person);
  await ok(at.person.at(`draft:${id}`).patch("/api/elements/bank", { description: "Mine" }));
  return { ...at, id, version: await versionOf(at.person, id) };
}

type World = Awaited<ReturnType<typeof world>>;
/** What `dp mcp` is asked, and in which folder it makes its draft. */
interface Job {
  args: (w: World) => Promise<object>;
  draft: (w: World) => string;
}
const IN_A_DRAFT: Job = { args: async (w) => ({ draft: w.id, version: await versionOf(w.person, w.id), operations: LIST }), draft: (w) => w.id };
const A_NEW_ONE: Job = { args: async () => ({ title: "Fresh", description: "Why", operations: LIST }), draft: () => "fresh" };

/** Let `dp mcp` do it, and kill it at its call number `at` (0: never). */
async function stopped(job: Job, at: number) {
  const w = await world();
  allow(deskOf(w.dir, AS));
  const [draft, args, main] = [job.draft(w), await job.args(w), mainOf(w.dir)];
  const kill = killedAt(w.dir, at);
  const t = await talkTo([w.dir, "--as", AS.as], "2025-06-18", [kill.preload]);
  const answer = t.call("propose_draft", args).catch(() => null);
  if (at) expect(await t.ended).toEqual({ code: null, signal: "SIGKILL" });
  const said = await answer;
  if (at) expect(said).toBeNull();
  else expect(said?.isError, said?.text).toBe(false);
  t.child.kill("SIGKILL");
  expect(t.junk()).toEqual([]);
  expect(mainOf(w.dir)).toEqual(main);
  return { ...w, draft, calls: kill.calls() };
}

/**
 * The numbers of the calls that are tried. DP_KILL_ALL=1 tries every one. Else those that put something in its place: what has a name for the time being
 * (`.tmp`, `.new-`, `.old-`) does not until it gets its own.
 */
function points(calls: readonly string[]): number[] {
  const all = process.env.DP_KILL_ALL === "1";
  const isTried = (call: string): boolean => call.startsWith("renameSync") || (!/\.tmp$|\/\.(?:new|old)-/.test(call) && (call.includes(LOCK_FOLDER) || /^(?:write|cp)/.test(call)));
  return calls.flatMap((call, i) => (all || isTried(call) ? [i + 1] : []));
}

/** The call that fills the lock. */
const UNFILLED = `writeSync ${LOCK_FOLDER}/${LOCK_FILE}`;

/** Try `work` at each of these calls, some at a time: each has a process of its own. The one that fills the lock comes last, because the clock is another one there. */
async function atEach(calls: readonly string[], work: (at: number) => Promise<void>): Promise<void> {
  const unfilled = calls.indexOf(UNFILLED) + 1;
  const next = points(calls)
    .filter((at) => at !== unfilled)
    .values();
  const some = async (): Promise<void> => {
    for (const at of next) await work(at);
  };
  await Promise.all(Array.from({ length: 6 }, some));
  await work(unfilled);
}

/**
 * A lock that was made and not filled yet names no process, so nobody can tell that its process is gone: it counts as left only when nothing touched
 * it for LOCK_LEFT_MS (modelLock.ts). Until then a save is refused in words and changes nothing. Then it is as if that time went by.
 */
async function waitsForLock(w: World, about: string): Promise<void> {
  const file = path.join(w.dir, LOCK_FOLDER, LOCK_FILE);
  expect(() => JSON.parse(fs.readFileSync(file, "utf-8")), about).toThrow();
  const before = filesOf(w.dir);
  let now = 0;
  const hurried = vi.spyOn(performance, "now").mockImplementation(() => (now += 1_000)); // nobody waits for the 5 seconds
  const refused = await w.person.patch("/api/elements/customer", { description: "Hers" });
  hurried.mockRestore();
  expect([refused.status, refused.json().detail], about).toEqual([422, "Another dp is saving this project at the moment, so this was not saved. Try again."]);
  expect(filesOf(w.dir), about).toEqual(before);
  const then = new Date(Date.now() - LOCK_LEFT_MS - 1_000);
  fs.utimesSync(file, then, then);
}

/** What a person can do in a project where a process was killed: save at once, let the agent go on, and put the draft back. */
async function goesOn(w: World & { draft: string }, about: string): Promise<void> {
  const [model, agent] = [w.person.at(`draft:${w.draft}`), w.agent(AS)];
  const began = performance.now();
  await ok(model.patch("/api/elements/customer", { description: "Hers" }));
  expect(performance.now() - began, about).toBeLessThan(LOCK_LEFT_MS / 10); // not after a time: the lock of a process that is gone is taken over
  const mine = await versionOf(w.person, w.draft);
  await send(agent, w.draft, [change("api", { owner: "Team B" })]);
  const look = await ok(w.person.get(`/api/drafts/${w.draft}/agent-changes`));
  expect(look.runs[0], about).toMatchObject({ usable: true, made: false });
  expect(
    look.rows.map((r: { key: string }) => r.key),
    about,
  ).toEqual(["el:api"]);
  await ok(w.person.post(`/api/drafts/${w.draft}/put-back`, { run: look.run, version: look.version }));
  expect(await versionOf(w.person, w.draft), about).toBe(mine);
  expect(fs.readdirSync(path.join(w.dir, LOCK_FOLDER)), about).toEqual([".gitignore"]);
  expect(
    fs.readdirSync(w.copies(w.draft)).filter((n) => !/^\d+$/.test(n)),
    about,
  ).toEqual([]);
}

const LONG = { timeout: 240_000 };

describe("dp mcp killed in the middle of a change", () => {
  it("of a draft that is there: the draft says what it said before or what it says after, its mark and copies agree, and everybody goes on", LONG, async () => {
    const whole = await stopped(IN_A_DRAFT, 0);
    const after = await versionOf(whole.person, whole.draft);
    const count = { before: 0, after: 0, copied: 0 };
    await atEach(whole.calls, async (at) => {
      const w = await stopped(IN_A_DRAFT, at);
      const about = `call ${at}: ${whole.calls[at - 1]}`;
      if (whole.calls[at - 1] === UNFILLED) await waitsForLock(w, about);
      const version = await versionOf(w.person, w.draft);
      const { runs, rows, changedSince } = await ok(w.person.get(`/api/drafts/${w.draft}/agent-changes`));
      const { agent } = JSON.parse(fs.readFileSync(path.join(w.folder(w.draft), "draft.json"), "utf-8"));
      expect(
        runs.every((r: { usable: boolean }) => r.usable),
        about,
      ).toBe(true);
      const states = rows.map((r: { state: string }) => r.state);
      if (version === after) {
        count.after++;
        // Nobody can miss that an agent was here, and all it did can be looked at.
        expect([runs.length, typeof agent?.by, changedSince], about).toEqual([1, "string", false]);
        expect(new Set(states), about).toEqual(new Set(["there"]));
      } else {
        count.before++;
        expect(version, about).toBe(w.version);
        expect(
          states.filter((s: string) => s !== "out"),
          about,
        ).toEqual([]);
        if (runs.length) count.copied++;
      }
      await goesOn(w, about);
    });
    // It was stopped in each part of the work.
    expect(Math.min(...Object.values(count)), JSON.stringify(count)).toBeGreaterThan(2);
  });

  /** What was there of a new draft after a kill at each call: null none, true all of it, else what a person finds. For two tests. */
  let ofNew: Promise<Map<string, string | boolean | null>> | null = null;
  const newDrafts = (): Promise<Map<string, string | boolean | null>> =>
    (ofNew ??= (async () => {
      const found = new Map<string, string | boolean | null>();
      const whole = await stopped(A_NEW_ONE, 0);
      const after = await versionOf(whole.person, whole.draft);
      await atEach(whole.calls, async (at) => {
        const w = await stopped(A_NEW_ONE, at);
        const about = `${String(at).padStart(3)} ${whole.calls[at - 1]!.replace(/\.\d+\.[0-9a-f]+\.tmp|-[0-9a-f]{12}/g, "")}`;
        if (whole.calls[at - 1] === UNFILLED) await waitsForLock(w, about);
        const [there, ...more] = (await ok(w.person.get("/api/state"))).drafts.filter((d: { id: string }) => d.id !== w.id);
        expect(more, about).toEqual([]);
        const version = there && (await ok(w.person.at(`draft:${there.id}`).get(`/api/drafts/${there.id}/agent-changes`))).version;
        if (version === after) {
          found.set(about, true);
          return goesOn(w, about);
        }
        found.set(about, there ? `"${there.title}" with nothing in it, ${there.agent ? "by an agent" : "and no word of an agent"}` : null);
        // With its title the agent finds it, and does the rest there. One without is a person's to discard, and the agent makes another.
        const agent = w.agent(AS);
        if (there?.title === "Fresh") return void expect((await send(agent, there.id, LIST)).version, about).toBe(after);
        if (there) await ok(w.person.delete(`/api/drafts/${there.id}`));
        expect((await ok(agent.post("/api/drafts", { title: "Fresh", operations: LIST }))).version, about).toBe(after);
      });
      return found;
    })());

  it("of a new draft: main is as it was, nobody waits, and what is left of the draft can be gone on with or discarded", LONG, async () => {
    const found = [...(await newDrafts()).values()];
    expect(found.filter((x) => x === null).length).toBeGreaterThan(3);
    expect(found.filter((x) => x === true).length).toBeGreaterThan(1);
  });

  it("of a new draft: it is there with all of its changes, or not at all", LONG, async () => {
    expect([...(await newDrafts())].filter(([, x]) => typeof x === "string").sort()).toEqual([]);
  });
});

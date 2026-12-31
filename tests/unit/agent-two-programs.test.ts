/** `dp serve` and `dp mcp` as two real programs on one project (Wave 36): a person in the page and a coding agent over the protocol change one draft hundreds of times at once; no change is lost, each that is refused was told so and left nothing, and nobody ever reads half a file. */

import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DraftCopies, isUsable, RUNS_KEPT } from "../../src/core/draftCopies.js";
import { LOCK_FOLDER } from "../../src/core/modelLock.js";
import { Project } from "../../src/core/project.js";
import * as texts from "../../src/mcp/texts.js";
import { element, newDraft, place } from "./agentDraftFixture.js";
import { endServers, serve, talkTo, versionIn } from "./agentProcessFixture.js";
import { tmpDir } from "./helpers.js";
import { allow, deskOf, endChildren, split } from "./mcpFixture.js";
import { random } from "./visibleFixture.js";

beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return () => vi.unstubAllEnvs();
});
afterEach(() => {
  endChildren();
  endServers();
});

/** How many changes each of the two makes. DP_TWO_SAVES asks for more. */
const SAVES = Number(process.env.DP_TWO_SAVES ?? 200);
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const BUSY = /^Another dP is saving this project at the moment/;

it("a person and an agent change one draft at once, and main too: every change that was taken is there, and no other", { timeout: 120_000 }, async () => {
  const at = place();
  const id = await newDraft(at.person);
  allow(deskOf(at.dir, { as: "every" }));
  const [page, agent] = await Promise.all([serve(at.dir), talkTo([at.dir, "--as", "every"])]);
  const [draft, folder] = [`draft:${id}`, at.folder(id)];
  const expected = { draft: new Set<string>(), main: new Set<string>() };
  let [personDone, agentDone] = [false, false];
  /** How often the agent was refused, and how many of its changes were taken while the person was still at it. */
  let [refused, beside] = [0, 0];

  /** The page: a new part in the draft, now and then one in main. dp never refuses it, but when it waited too long. */
  const person = async (): Promise<void> => {
    const next = random(1);
    for (let i = 0; i < SAVES; i++) {
      const [model, name] = i % 5 === 4 ? (["main", `Main ${i}`] as const) : ([draft, `Person ${i}`] as const);
      for (;;) {
        const r = await page.api("POST", "/api/elements", { kind: "person", name }, model);
        if (r.status === 200) break;
        expect([r.status, r.body.detail]).toEqual([422, expect.stringMatching(BUSY)]);
      }
      expected[model === "main" ? "main" : "draft"].add(name);
      // A few as fast as it can, then with a moment for the agent to read and to propose; now and then until it got one in, however slow the computer is.
      if (next() < 0.4) await pause(next() * 90);
      const had = beside;
      if (i % 10 === 9) while (!agentDone && beside === had) await pause(5);
    }
    personDone = true;
  };

  /** The agent: each try has a name of its own, so that one which was refused can be looked for. */
  const proposes = async (): Promise<void> => {
    let version = versionIn((await agent.call("get_plan", { draft: id })).text);
    for (let i = 0, tries = 0; i < SAVES; tries++) {
      const name = `Agent ${i} try ${tries}`;
      const r = await agent.call("propose_draft", { draft: id, version, operations: [element("softwareSystem", name)] });
      if (!r.isError) {
        expected.draft.add(name);
        version = versionIn(r.text);
        i++;
        if (!personDone) beside++;
        continue;
      }
      refused++;
      const { outside, inside } = split(r.text);
      if (outside.startsWith(texts.MOVED_ON)) version = versionIn((await agent.call("get_plan", { draft: id })).text);
      else expect(inside).toMatch(BUSY);
    }
    agentDone = true;
  };

  /** Somebody who reads the files meanwhile, as git or an editor does. */
  let looks = 0;
  const files = ["workspace.json", "designperspectives.json", "draft.json"].map((f) => path.join(folder, f)).concat(path.join(at.dir, "architecture", "workspace.json"));
  const reads = async (): Promise<void> => {
    while (!personDone || !agentDone) {
      for (const f of files) expect(() => JSON.parse(fs.readFileSync(f, "utf-8")), f).not.toThrow();
      looks++;
      await pause(2);
    }
  };
  await Promise.all([person(), proposes(), reads()]);
  expect(looks).toBeGreaterThan(SAVES);

  const namesIn = (dir?: string): string[] => {
    const { people, softwareSystems } = new Project(at.dir, undefined, dir).workspace.model;
    return [...people, ...softwareSystems].map((e) => e.name).filter((n) => /^(?:Person|Main|Agent) /.test(n));
  };
  expect(namesIn(folder).sort()).toEqual([...expected.draft].sort());
  expect(namesIn().sort()).toEqual([...expected.main].sort());
  // They did work at the same time, and the agent was in somebody's way or the other way round.
  expect(Math.min(refused, beside)).toBeGreaterThan(5);
  expect(agent.junk()).toEqual([]);
  expect(agent.said.err).toBe("");

  // What a person needs to look at it is whole: the mark, the runs that are kept, and the draft before and after each.
  const runs = new DraftCopies(at.dir).runs(id);
  expect(runs).toHaveLength(RUNS_KEPT);
  expect(runs.every(isUsable)).toBe(true);
  expect(JSON.parse(fs.readFileSync(path.join(folder, "draft.json"), "utf-8")).agent).toEqual({ by: expect.any(String), at: expect.any(String) });
  expect(fs.readdirSync(path.join(at.dir, LOCK_FOLDER))).toEqual([".gitignore"]);
  expect(fs.readdirSync(at.copies(id)).filter((n) => n.startsWith("."))).toEqual([]);
  expect(fs.readdirSync(folder).filter((n) => n.startsWith("."))).toEqual([]);
});

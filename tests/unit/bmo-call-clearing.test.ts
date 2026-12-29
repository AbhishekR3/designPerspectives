/** When the files of a prompt about an observed call go (Wave 29): whatever a program or an agent made of the manifest, during a Test of the command, after a crash, and with a project that leaves its hub. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import type { Selectors } from "../../src/assistant/runTask.js";
import { clearLeftCalls } from "../../src/assistant/waitingCall.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { ANSWER, app, CALL, closeApps, filesIn, program, written } from "./bmoCallFixture.js";
import { ok, tmpDir, type Client } from "./helpers.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await closeApps();
});

const OTHER: Selectors = { task: "explain", element: "database", lens: "architect" };
const clearLog = (c: Client, discard = false) => c.delete(`/api/testing/calls${discard ? "?discard=1" : ""}`);

const FS = 'const fs = require("fs");';
/** What an agent, or the program of a command, can do to the manifest beside the prompt. */
const MANIFESTS: [string, string][] = [
  ["deleted", `${FS} fs.rmSync("handoff.json");`],
  ["broken", `${FS} fs.writeFileSync("handoff.json", "{");`],
  [
    "made that of another prompt",
    `${FS} const m = JSON.parse(fs.readFileSync("handoff.json", "utf-8")); fs.writeFileSync("handoff.json", JSON.stringify({ ...m, template: "ask@6", tag: "0123456789ab" }));`,
  ],
];

/** A program that answers only once `go` was called, and `started`, which waits until it runs. */
function slowProgram() {
  const dir = tmpDir();
  const [here, goOn] = [path.join(dir, "started"), path.join(dir, "go")];
  const js = `${FS} fs.writeFileSync(${JSON.stringify(here)}, ""); const t = setInterval(() => { if (!fs.existsSync(${JSON.stringify(goOn)})) return; clearInterval(t); fs.writeFileSync("result.json", ${JSON.stringify(ANSWER)}); }, 10);`;
  return {
    js,
    started: () => vi.waitFor(() => expect(fs.existsSync(here)).toBe(true), { timeout: 10_000, interval: 10 }),
    go: () => fs.writeFileSync(goOn, ""),
  };
}

describe("a command", () => {
  it.each([
    ...MANIFESTS.map(([what, js]): [string, string] => [`the manifest was ${what}`, js]),
    ["the answer says that it is for another prompt", `${FS} fs.writeFileSync("result.json", JSON.stringify({ dp: "0123456789ab", ...${ANSWER} }));`],
    ["the answer names something that is no prompt", `${FS} fs.writeFileSync("result.json", JSON.stringify({ dp: "mine", ...${ANSWER} }));`],
  ])("a run about a call leaves nothing of dp's own when %s", async (_what, js) => {
    const { c, folder } = await app({ bmo: program(`${js} fs.writeFileSync("ran.txt", "");`) });
    const { hash } = await ok(c.post("/api/bmo/preview", CALL));
    await c.post("/api/bmo/run", { ...CALL, hash });
    // The program's own file is not dp's to remove.
    expect(filesIn(folder)).toEqual(["ran.txt"]);
  });

  it("a run about a call keeps its files until it is over, although the run log is cleared meanwhile", async () => {
    const slow = slowProgram();
    const { c, folder, testing } = await app({ bmo: program(slow.js) });
    const { hash } = await ok(c.post("/api/bmo/preview", CALL));
    const run = c.post("/api/bmo/run", { ...CALL, hash });
    await slow.started();
    await ok(clearLog(c));
    expect(testing.state().calls).toEqual([]);
    expect(filesIn(folder)).toContain("prompt.md");
    slow.go();
    expect((await ok(run)).answer.counts).toMatchObject({ cited: 1 });
    expect(filesIn(folder)).toEqual([]);
  });

  it("clearing the run log takes a waiting call away during a Test of the command too", async () => {
    const slow = slowProgram();
    const { c, folder } = await app({ bmo: program(slow.js) });
    await written(c);
    const test = c.post("/api/bmo/test", { route: "command" });
    await slow.started();
    await ok(clearLog(c));
    expect(filesIn(folder)).toEqual([]);
    slow.go();
    await test;
  });
});

describe("a hand-off about a call", () => {
  it.each(MANIFESTS)("is known by the first line of its prompt when the manifest was %s, and an unread answer is asked about", async (_what, js) => {
    const { c, dir, folder, testing } = await app();
    const spoiled = async (): Promise<void> => {
      await written(c);
      execFileSync(process.execPath, ["-e", js], { cwd: folder });
    };
    await spoiled();
    clearLeftCalls(() => [dir]);
    expect(filesIn(folder)).toEqual([]);

    await spoiled();
    fs.writeFileSync(path.join(folder, "result.json"), ANSWER);
    const kept = await clearLog(c);
    expect([kept.status, kept.json().unread]).toEqual([409, true]);
    expect(filesIn(folder)).toEqual(expect.arrayContaining(["call.json", "prompt.md", "result.json"]));
    expect(testing.state().calls).toHaveLength(1);
    await ok(clearLog(c, true));
    expect(filesIn(folder)).toEqual([]);
  });

  it("its answer goes, after a question, although another prompt took its place; that prompt and an answer to it stay", async () => {
    const { c, folder } = await app();
    await written(c);
    await written(c, OTHER);
    const others = filesIn(folder);
    expect(others).not.toContain("call.json");
    const result = path.join(folder, "result.json");
    fs.writeFileSync(result, ANSWER);
    expect((await clearLog(c)).status).toBe(409);
    expect(filesIn(folder)).toEqual([...others, "result.json"].sort());
    await ok(clearLog(c, true));
    expect(filesIn(folder)).toEqual(others);

    fs.writeFileSync(result, citedAnswer([{ text: "Small services are easier to change." }]));
    await ok(clearLog(c, true));
    expect(filesIn(folder)).toEqual([...others, "result.json"].sort());
  });
});

describe("a project that brings folders under dp's names", () => {
  it("cannot keep the run log from being cleared, and the folders stay", async () => {
    const { c, folder, testing } = await app();
    fs.mkdirSync(path.join(folder, "call.json"), { recursive: true });
    fs.mkdirSync(path.join(folder, "result.json", "deep"), { recursive: true });
    await ok(clearLog(c, true));
    expect(testing.state().calls).toHaveLength(0);
    expect(filesIn(folder)).toEqual(["call.json", "result.json"]);
  });

  it("nor with a prompt about a call beside a folder in the place of its handoff.json", async () => {
    const { c, folder, testing } = await app();
    await written(c);
    fs.rmSync(path.join(folder, "handoff.json"));
    fs.mkdirSync(path.join(folder, "handoff.json", "deep"), { recursive: true });
    await ok(clearLog(c, true));
    expect(testing.state().calls).toHaveLength(0);
    expect(filesIn(folder)).toEqual(["handoff.json"]);
  });
});

describe("what a crash leaves", () => {
  it("dp's own temporary files go with the prompt, and without one; nothing else does, and no link is followed", async () => {
    const { c, dir, folder } = await app();
    const temps = [".prompt.md.4242.0123456789ab.tmp", ".call.json.4242.0123456789ab.tmp"];
    const kept = [".notes.md.4242.0123456789ab.tmp", ".prompt.md.4242.tmp", "prompt.md.bak"];
    const target = path.join(dir, "target.txt");
    fs.writeFileSync(target, "x");
    const put = (): void => {
      for (const name of [...temps, ...kept]) fs.writeFileSync(path.join(folder, name), "x");
    };
    await written(c);
    put();
    const link = ".schema.json.4242.0123456789ab.tmp";
    fs.symlinkSync(target, path.join(folder, link));
    await ok(clearLog(c));
    expect(filesIn(folder)).toEqual([...kept, link].sort());
    put();
    clearLeftCalls(() => [dir]);
    expect(filesIn(folder)).toEqual([...kept, link].sort());
    expect(fs.readFileSync(target, "utf-8")).toBe("x");
  });

  it("nothing of a call stands beside the manifest of the prompt that takes its place", async () => {
    const { c, folder } = await app();
    await written(c);
    const { hash } = await ok(c.post("/api/bmo/preview", { ...OTHER, route: "handoff" }));
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (path.basename(String(to)) === "prompt.md") throw new Error("dp was stopped here");
      rename(from, to);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await c.post("/api/bmo/handoff", { ...OTHER, hash })).status).toBeGreaterThanOrEqual(400);
    const now = filesIn(folder);
    expect(now).toContain("handoff.json");
    for (const name of ["prompt.md", "call.json"]) expect(now).not.toContain(name);
  });
});

describe("a project that is taken off its hub", () => {
  /** A hub whose project "payments" has a prompt about a call waiting. */
  async function hubWith(): Promise<{ dir: string; waiting: string }> {
    const { c, folder } = await app();
    await written(c);
    const dir = tmpDir();
    copyDemoHub(dir);
    const waiting = bmoHandoffDir(path.join(dir, "payments"));
    fs.cpSync(folder, waiting, { recursive: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    return { dir, waiting };
  }

  it("leaves no prompt about a call behind, although its files are kept", async () => {
    const { dir, waiting } = await hubWith();
    await createHubApp(dir).hub.removeProject("payments");
    expect(filesIn(waiting)).toEqual([]);
    expect(fs.existsSync(path.join(dir, "payments", "architecture", "workspace.json"))).toBe(true);
  });

  it("nothing is removed on a read-only server, or through a link", async () => {
    const one = await hubWith();
    await createHubApp(one.dir, { readOnly: true }).hub.removeProject("payments");
    expect(filesIn(one.waiting)).toContain("call.json");

    const two = await hubWith();
    const away = path.join(two.dir, "elsewhere");
    fs.renameSync(two.waiting, away);
    fs.symlinkSync(away, two.waiting);
    await createHubApp(two.dir).hub.removeProject("payments");
    expect(filesIn(away)).toContain("call.json");
  });
});

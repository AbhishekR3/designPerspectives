/** Work that is done when dp ends (`whenDpEnds` in core/childRun.ts, Wave 38b): once, after the programs that dp runs were ended, at an exit and at each stop signal; not after it was taken back; and dp listens for its end only while something waits for it. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runChild, whenDpEnds } from "../../src/core/childRun.js";
import { tmpDir } from "./helpers.js";

const EVENTS = ["exit", "SIGINT", "SIGTERM", "SIGHUP"] as const;
const handlers = (): number[] => EVENTS.map((e) => process.listenerCount(e));

const children: (() => void)[] = [];
afterEach(() => {
  for (const end of children.splice(0)) end();
});

describe("what waits for the end of dP", () => {
  it("is listened for while something waits, and no longer", async () => {
    const before = handlers();
    const more = before.map((n) => n + 1);
    const [first, second] = [whenDpEnds(() => {}), whenDpEnds(() => {})];
    expect(handlers()).toEqual(more); // once for all of it
    first();
    first(); // taken back twice is no harm
    expect(handlers()).toEqual(more);

    // A program that starts and ends meanwhile takes nothing away from the work that waits.
    const call = { cwd: tmpDir(), env: { PATH: "/usr/bin:/bin" }, stdin: "", timeoutMs: 10_000, maxStdoutBytes: 1000, stderr: { bytes: 8, keep: "end" }, ending: "kill" } as const;
    expect(await runChild({ ...call, argv: ["/bin/sh", "-c", "exit 0"] })).toMatchObject({ ok: true });
    expect(handlers()).toEqual(more);
    const running = runChild({ ...call, argv: ["/bin/sh", "-c", "read line"] });
    second();
    expect(handlers()).toEqual(more); // the program still runs
    await running;
    expect(handlers()).toEqual(before);
  });
});

/** A program of its own that uses `whenDpEnds`: `body` has `say` (a line at once), `alive` (whether a process runs) and `child`, a program that runs for a minute. */
async function program(
  body: string,
): Promise<{ said: () => string[]; until: (line: string) => Promise<void>; kill: (signal: NodeJS.Signals) => void; ended: Promise<{ code: number | null; signal: NodeJS.Signals | null }> }> {
  const file = path.join(tmpDir(), "program.ts");
  const from = JSON.stringify(pathToFileURL(path.resolve("src", "core", "childRun.ts")).href);
  fs.writeFileSync(
    file,
    `import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { runChild, whenDpEnds } from ${from};
const say = (line: string): void => void fs.writeSync(1, line + "\\n");
let child = 0;
// The system takes a moment to end a program, so this looks for two seconds. One that is over is a zombie until node asks for its end.
const alive = (): boolean => {
  for (const until = Date.now() + 2000; Date.now() < until; ) {
    const { stdout } = spawnSync("ps", ["-o", "stat=", "-p", String(child)], { encoding: "utf-8" });
    if (/^\\s*(Z|$)/.test(stdout)) return false;
  }
  return true;
};
const start = (): void => {
  void runChild({
    argv: ["/bin/sh", "-c", "sleep 60"], cwd: "/", env: { PATH: "/usr/bin:/bin" }, stdin: "", timeoutMs: 60_000, maxStdoutBytes: 1000, stderr: { bytes: 8, keep: "end" }, ending: "kill",
    spawn: (command, args, options) => {
      const c = spawn(command, args, options);
      child = c.pid!;
      return c;
    },
  });
};
${body}
`,
  );
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), file], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(() => child.kill("SIGKILL"));
  let [out, err] = ["", ""];
  const look = new Set<() => void>();
  child.stdout.on("data", (b: Buffer) => {
    out += b.toString("utf-8");
    for (const l of look) l();
  });
  child.stderr.on("data", (b: Buffer) => (err += b.toString("utf-8")));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
  const said = (): string[] => out.split("\n").slice(0, -1);
  return {
    said,
    kill: (signal) => child.kill(signal),
    ended,
    until: (line) =>
      new Promise((resolve, reject) => {
        const l = (): void => void (said().includes(line) && (look.delete(l), resolve()));
        look.add(l);
        l();
        void ended.then(() => reject(new Error(`It ended before it said "${line}": ${out}${err}`)));
      }),
  };
}

/** Three things wait; the second one fails, and the third is taken back. */
const WAITING = `
start();
whenDpEnds(() => say("first, the program " + (alive() ? "runs" : "is ended")));
whenDpEnds(() => { say("second"); throw new Error("no"); });
whenDpEnds(() => say("taken back"))();
whenDpEnds(() => say("last"));
`;
const DONE = ["first, the program is ended", "second", "last"];

describe("when dP ends", () => {
  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("by %s: the program first, then the work, each once, and dP ends by that signal", async (signal) => {
    const p = await program(`${WAITING}say("ready");`);
    await p.until("ready");
    p.kill(signal);
    expect(await p.ended).toEqual({ code: null, signal });
    expect(p.said()).toEqual(["ready", ...DONE]);
  });

  it("by an exit of its own, with its own code", async () => {
    const p = await program(`${WAITING}process.exit(3);`);
    expect(await p.ended).toEqual({ code: 3, signal: null });
    expect(p.said()).toEqual(DONE);
  });

  it("by a signal that dP handles itself, as dp serve does: once, though the exit follows; what comes to wait after that is done at the exit", async () => {
    const p = await program(`
const close = (): never => { say("closed"); whenDpEnds(() => say("came later")); process.exit(0); };
process.on("SIGTERM", () => void setTimeout(close, 50));
${WAITING}say("ready");`);
    await p.until("ready");
    p.kill("SIGTERM");
    expect(await p.ended).toEqual({ code: 0, signal: null });
    expect(p.said()).toEqual(["ready", ...DONE, "closed", "came later"]);
  });
});

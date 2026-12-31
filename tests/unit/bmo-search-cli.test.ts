/** `dp bmo run` with the code that a search finds (Wave 14b): what the preview prints, the hand-off it writes and the reply it reads back after another file changed, the index of the project, and the requests that search for nothing. No network, no model. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir, readFound } from "../../src/assistant/handoffBackend.js";
import { CODE, git, hasIndex, LONG, place, QUESTION, TAIL_AT } from "./bmoSearchFixture.js";
import { tmpDir } from "./helpers.js";
import { write } from "./retrievalFixture.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
interface Out {
  status: number | null;
  stdout: string;
  stderr: string;
}
const dp = (...args: string[]): Promise<Out> => dpWith({}, ...args);
const dpWith = (env: NodeJS.ProcessEnv, ...args: string[]): Promise<Out> =>
  new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", ...args], { env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
const askIn = (root: string, ...more: string[]) => dp("bmo", "run", "ask", root, "--question", QUESTION, ...more);
const lines = (r: Out): string[] => r.stderr.split("\n");
const SAID = "dP searched the code for the words of the request and";
const REPLY = citedAnswer([{ text: "The wombat has no quokka.", cites: [{ kind: "file", ref: LONG, lines: `${TAIL_AT}-${TAIL_AT + 1}` }] }]);

describe("dp bmo run ask", () => {
  it("prints each found piece with its lines and the words it was found by, how many values are hidden, and the sentence on the search; and stores the index", async () => {
    const { root } = place();
    const r = await askIn(root);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Nothing was written.");
    expect(lines(r)).toContain(`${SAID} added 2 parts of files.`);
    expect(r.stderr).toMatch(/^Files in the prompt: 2 \(\d+ bytes\)\.$/m);
    expect(r.stderr).toMatch(new RegExp(`^  ${LONG}  \\d+ bytes, lines ${TAIL_AT}-${TAIL_AT + 4}, found by search: [a-z, ]*wombat[a-z, ]*, 1 value hidden$`, "m"));
    expect(r.stderr).toMatch(/^ {2}lib\/other\.ts {2}\d+ bytes, lines 1-1, found by search: [a-z, ]*quokka[a-z, ]*$/m);
    expect(r.stdout).toBe("");
    expect(hasIndex(root)).toBe(true);
  }, 60_000);

  it("writes the hand-off with the list of what was found, and reads the reply after another file changed, though a new search finds something else", async () => {
    const { root } = place();
    const wrote = await askIn(root, "--yes-send");
    expect(wrote.status, wrote.stderr).toBe(0);
    expect(
      readFound(root)!
        .pieces.map((p) => `${p.path}:${p.first}`)
        .sort(),
    ).toEqual(["lib/other.ts:1", `${LONG}:${TAIL_AT}`]);
    // The prompt holds the words of the question, and lies in the project: it is never found itself.
    expect((await askIn(root)).stderr).not.toContain("  architecture/");
    fs.writeFileSync(path.join(bmoHandoffDir(root), "result.json"), REPLY);
    write(root, { "src/better.ts": "wombat(quokka, wombat, quokka);\n" });
    const read = await askIn(root, "--read-result");
    expect(read.status, read.stderr).toBe(0);
    expect(read.stdout).toContain("The wombat has no quokka.");
    expect(read.stderr).not.toContain("src/better.ts");
    expect((await askIn(root)).stderr).toContain("  src/better.ts  ");
    write(root, { "lib/other.ts": "export const wombatQuokkaElsewhere = 'no';\n" });
    const stale = await askIn(root, "--read-result");
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain("The answer was written for another prompt: write the files again");
    expect(stale.stdout).toBe("");
  }, 60_000);
});

describe("what counts is asked again after the search", () => {
  /** The search asks git which files it ignores: here that git changes a file of the project first. dp hands git a short environment, so the script holds its own PATH. */
  function changingGit(from: string, to: string): NodeJS.ProcessEnv {
    const bin = tmpDir();
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\nPATH="${process.env.PATH}"\ncase "$*" in *ls-files*) cp "${from}" "${to}" ;; esac\nexec git "$@"\n`, { mode: 0o755 });
    return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  }
  const settings = (more: object): string => JSON.stringify({ enabled: true, backend: "handoff", ...more });

  it("LLM use that is switched off meanwhile: nothing is written; the same settings written again stop nothing", async () => {
    for (const [after, status] of [
      [{ enabled: false }, 1],
      [{}, 0],
    ] as const) {
      const { root } = place();
      git(root, "init", "-q");
      const [now, then] = [path.join(root, ".dp", "bmo.json"), path.join(tmpDir(), "bmo.json")];
      fs.mkdirSync(path.dirname(now), { recursive: true });
      fs.writeFileSync(now, settings({}), { mode: 0o600 });
      fs.writeFileSync(then, settings(after));
      const r = await dpWith(changingGit(then, now), "bmo", "run", "ask", root, "--question", QUESTION, "--yes-send");
      expect(r.status, r.stderr).toBe(status);
      expect(fs.existsSync(path.join(bmoHandoffDir(root), "prompt.md"))).toBe(status === 0);
      if (status) expect(r.stderr).toContain("changed while dP searched the code, so nothing was sent. Run the command again.");
    }
  }, 60_000);
});

describe("what says less", () => {
  it("one part, and none: the sentence says so, and a question without a word says why nothing was searched", async () => {
    const { root } = place({ "lib/other.ts": CODE["lib/other.ts"]! });
    expect(lines(await askIn(root))).toContain(`${SAID} added 1 part of a file.`);
    const none = await dp("bmo", "run", "ask", root, "--question", "Where is the platypus?");
    expect(lines(none)).toEqual(expect.arrayContaining(["Files in the prompt: 0.", `${SAID} found nothing that fits.`]));
    const blank = await dp("bmo", "run", "ask", root, "--question", "???");
    expect(lines(blank)).toContain("The code was not searched: the request has no word to search for.");
  }, 60_000);

  it("a question that names an object leaves no index, and a diagram and a context pack are searched for nothing", async () => {
    const { root } = place();
    const named = await askIn(root, "--element", "orders");
    expect(lines(named)).toContain(`${SAID} added 1 part of a file.`);
    const diagram = await dp("bmo", "run", "explain", root, "--diagram", "containers-shop");
    expect(diagram.stderr).toContain("Preview hash: ");
    const pack = await dp("context", "orders", root, "--code");
    expect(pack.status, pack.stderr).toBe(0);
    for (const r of [diagram, pack]) expect(r.stdout + r.stderr).not.toMatch(/found by search|dP searched the code|wombat/i);
    expect(hasIndex(root)).toBe(false);
  }, 60_000);
});

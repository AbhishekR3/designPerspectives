/** `dp digest accept` and `discard`, and `dp digest build --summary` (COD-13, Wave 22): a person decides about the very text they saw, nothing is sent or written before they say so, and what each command prints and ends with. */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { BMO_HANDOFF_INSTRUCTION, bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import { DIGEST_EXIT, program } from "../../src/cli.js";
import * as ops from "../../src/core/modelEdits.js";
import type { Project } from "../../src/core/project.js";
import { presetRoles, saveRoles } from "../../src/core/roles.js";
import { withMark } from "../../src/import/digestFacts.js";
import { DigestShelf } from "../../src/import/digests.js";
import { readAccepted, readProposal, summaryHash, writeAccepted, writeProposal, type ProposedSummary } from "../../src/import/digestSummaries.js";
import { writeIntake } from "../../src/import/intake.js";
import { isoDay } from "../../src/shared/decisionAlerts.js";
import * as words from "../../src/shared/digestWords.js";
import { build, built, DAY, digestsDir, gitInit, holds, SECRET, shop, write } from "./digestFixture.js";
import { tmpDir } from "./helpers.js";

interface Out {
  status: number | null;
  stdout: string;
  stderr: string;
}
const tsx = path.resolve("node_modules", ".bin", "tsx");
/** Runs `dp` as another program would, not on a terminal, and without blocking this process: a stand-in server in it can answer. */
const dpWith = (env: Record<string, string>, ...args: string[]): Promise<Out> =>
  new Promise((resolve) => {
    const child = spawn(tsx, ["src/cli.ts", ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const out = { stdout: "", stderr: "" };
    child.stdout.on("data", (d) => (out.stdout += d));
    child.stderr.on("data", (d) => (out.stderr += d));
    child.on("close", (status) => resolve({ status, ...out }));
  });
const dp = (...args: string[]): Promise<Out> => dpWith({}, ...args);
const digest = (...args: string[]): Promise<Out> => dp("digest", ...args);

const { done, refused, noModel } = DIGEST_EXIT;
const TEXT = "It takes an order and charges the card.";
const AT = `${DAY}T09:30:00.000Z`;
const short = (hash: string): string => hash.slice(0, words.HASH_LEAST);
const printOf = (project: Project, id = "orders"): string => new DigestShelf(project).digest(id).fingerprint!;
/** What BMO proposed, and the hash of it. */
const propose = (project: Project, over: Partial<ProposedSummary> = {}, id = "orders"): string =>
  summaryHash(
    "proposed",
    writeProposal(project.root, id, { text: TEXT, by: "Ada", at: AT, fingerprint: printOf(project, id), backend: "ollama", model: "llama3", ...over }),
    readAccepted(digestsDir(project.root), id),
  );
const accept = (project: Project, text = TEXT): string => summaryHash("accepted", writeAccepted(project.root, "orders", { text, by: "Ada", at: DAY, fingerprint: printOf(project) }));
const summaryFile = (root: string): string => path.join(digestsDir(root), "orders.summary.md");
/** The line of a part in `dp digest status`. */
const lineOf = async (root: string, id = "orders"): Promise<string> => (await digest("status", root)).stdout.split("\n").find((l) => l.includes(`(${id})`))!;
/** Git has a name for the person here. */
function named(root: string, name: string): void {
  gitInit(root, ".dp/\n");
  execFileSync("git", ["config", "user.name", name], { cwd: root });
}

describe("dp digest accept and discard", { timeout: 60_000 }, () => {
  it("without --yes shows the summary and the command for that very text, and changes nothing", async () => {
    const project = await built();
    const { root } = project;
    const hash = propose(project);
    const before = holds(root, true);
    for (const what of ["accept", "discard"] as const) {
      const r = await digest(what, "orders", root);
      expect([r.status, r.stdout.split("\n")]).toEqual([refused, ["Summary of The orders (orders):", `  ${TEXT}`, "An LLM wrote it: llama3.", `Ada asked for it on ${DAY} 09:30 UTC.`, ""]]);
      expect(r.stderr).toBe(`${words.notDecided(what, `dp digest ${what} orders ${root} --yes ${short(hash)}`)}\n`);
    }
    expect(holds(root, true)).toEqual(before);
  });

  it("--yes goes on only with at least 12 characters of the hash of the summary that is there now", async () => {
    const project = await built();
    const older = propose(project, { text: "An older one." });
    const hash = propose(project);
    const other = `${hash.slice(0, 20)}${hash[20] === "0" ? "1" : "0"}`;
    const before = holds(project.root, true);
    for (const what of ["accept", "discard"]) {
      for (const [yes, why] of [
        [hash.slice(0, 11), words.HASH_SHORT],
        ["", words.HASH_SHORT],
        [short(older), words.SUMMARY_OTHER],
        ["0".repeat(64), words.SUMMARY_OTHER],
        [other, words.SUMMARY_OTHER],
        [`${hash}0`, words.SUMMARY_OTHER],
      ] as const) {
        const r = await digest(what, "orders", project.root, "--yes", yes);
        expect([r.status, r.stdout, r.stderr], `${what} ${yes}`).toEqual([refused, "", `${why}\n`]);
      }
    }
    expect(holds(project.root, true)).toEqual(before);
    expect((await digest("accept", "orders", project.root, "--yes", hash.slice(0, 21))).status).toBe(done);
    expect(readAccepted(digestsDir(project.root), "orders")!.text).toBe(TEXT);
  });

  it("accept, then status, then discard: with the name git has and the day, and each says where the file is", async () => {
    const project = await built();
    named(project.root, "Grace");
    const hash = propose(project);
    expect(await lineOf(project.root)).toBe(`  The orders (orders): up to date (2 files, built ${DAY}). A summary waits for you.`);

    const yes = await digest("accept", "orders", project.root, "--yes", short(hash));
    expect([yes.status, yes.stdout], yes.stderr).toEqual([done, `${words.summaryAccepted("orders.summary.md", "Grace")}\n`]);
    expect(yes.stdout).toMatch(/^Wrote architecture\/import\/digests\/orders\.summary\.md\. .*Grace.* meant to be committed\.\n$/);
    const today = isoDay();
    expect(readAccepted(digestsDir(project.root), "orders")).toEqual({ text: TEXT, by: "Grace", at: today, fingerprint: printOf(project) });
    expect(readProposal(project.root, "orders")).toBeNull();
    expect(await lineOf(project.root)).toBe(`  The orders (orders): up to date (2 files, built ${DAY}). Summary: ${words.acceptedWords("Grace", today)}.`);

    // There is nothing to accept any more, whatever is said.
    for (const more of [[], ["--yes", short(hash)]]) {
      const again = await digest("accept", "orders", project.root, ...more);
      expect([again.status, again.stdout, again.stderr]).toEqual([refused, "", `${words.nothingToAccept({ by: "Grace", at: today })}\n`]);
    }
    const shown = await digest("discard", "orders", project.root);
    expect(shown.stdout).toContain(`An LLM wrote it; dP does not know which.\n${words.acceptedWords("Grace", today)}.\n`);
    // The hash of the proposal says nothing about the accepted one, which this command has to name.
    const late = await digest("discard", "orders", project.root, "--yes", short(hash));
    expect([late.status, late.stdout, late.stderr]).toEqual([refused, "", `${words.SUMMARY_OTHER}\n`]);
    const printed = /--yes ([0-9a-f]+)/.exec(shown.stderr)![1]!;
    expect(printed).toBe(short(summaryHash("accepted", readAccepted(digestsDir(project.root), "orders")!)));
    const gone = await digest("discard", "orders", project.root, "--yes", printed);
    expect([gone.status, gone.stdout]).toEqual([done, `${words.summaryDiscarded("accepted", "orders.summary.md")}\n`]);
    expect(fs.existsSync(summaryFile(project.root))).toBe(false);
    expect(await lineOf(project.root)).toBe(`  The orders (orders): up to date (2 files, built ${DAY})`);
  });

  it("discards the proposal first and says so, and accept says that it takes the place of the one before", async () => {
    const project = await built();
    accept(project, "The old one.");
    expect((await digest("accept", "orders", project.root)).stdout).not.toContain(words.TAKES_PLACE);
    const hash = propose(project);
    expect((await digest("accept", "orders", project.root)).stdout).toContain(`${words.TAKES_PLACE}\n`);
    expect((await digest("discard", "orders", project.root)).stdout).not.toContain(words.TAKES_PLACE);
    const r = await digest("discard", "orders", project.root, "--yes", short(hash));
    expect([r.status, r.stdout]).toEqual([done, `${words.summaryDiscarded("proposed", "orders.summary.md")}\n`]);
    expect([readProposal(project.root, "orders"), readAccepted(digestsDir(project.root), "orders")!.text]).toEqual([null, "The old one."]);
  });

  it("does not write over a summary that came into the project after the proposal was shown", async () => {
    const project = await built();
    const hash = propose(project);
    accept(project, "A colleague's, from a pull.");
    const r = await digest("accept", "orders", project.root, "--yes", short(hash));
    expect([r.status, r.stdout, r.stderr]).toEqual([refused, "", `${words.SUMMARY_OTHER}\n`]);
    expect(readAccepted(digestsDir(project.root), "orders")!.text).toBe("A colleague's, from a pull.");
    expect((await digest("accept", "orders", project.root)).stdout).toContain(words.TAKES_PLACE);
  });

  it("names nobody when git has no name for the person", async () => {
    const project = await built();
    const nobody = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const r = await dpWith(nobody, "digest", "accept", "orders", project.root, "--yes", short(propose(project)));
    expect([r.status, r.stdout], r.stderr).toEqual([done, `${words.summaryAccepted("orders.summary.md", null)}\n`]);
    expect(readAccepted(digestsDir(project.root), "orders")!.by).toBeNull();
  });

  it("says of a summary that the digest moved on from it that it is out of date, before and after it is accepted", async () => {
    const project = await built();
    const hash = propose(project);
    expect((await digest("accept", "orders", project.root)).stdout).not.toContain(words.SUMMARY_OLD);
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    await build(project);
    expect((await digest("accept", "orders", project.root)).stdout).toContain(`${words.SUMMARY_OLD}\n`);
    expect(await lineOf(project.root)).toMatch(/: up to date \(.*\)\. A summary waits for you \(out of date\)\.$/);
    expect((await digest("accept", "orders", project.root, "--yes", short(hash))).status).toBe(done);
    expect(await lineOf(project.root)).toMatch(/\. Summary: The project's files say .+ accepted this on [\d-]+ \(out of date\)\.$/);
    // The reason why the digest itself is not up to date stands before it.
    write(project.root, { "src/api/orders/place.ts": "export function placeOrder() { return 1; }\n" });
    expect(await lineOf(project.root)).toMatch(/: out of date \(.*\)\. 1 file changed: src\/api\/orders\/place\.ts\. Summary: /);
  });

  it("prints nothing that acts on the terminal: not from a name, a model or a planted file", async () => {
    const evil = "Bad\u001b[31mred\u202eName\nTwo";
    const project = await built({ names: { orders: evil } });
    propose(project, { model: evil });
    const shown = await digest("accept", "orders", project.root);
    expect(shown.stdout).toContain("Summary of Bad [31mred Name Two (orders):\n");
    expect(shown.stdout).toContain("An LLM wrote it: Bad [31mred Name Two.\n");
    const status = await digest("status", project.root);
    expect(status.stdout).toContain("Bad [31mred Name Two (orders): up to date");
    await digest("discard", "orders", project.root, "--yes", short(summaryHash("proposed", readProposal(project.root, "orders")!)));

    // One with dp's own mark, as a repository could bring it, is no summary at all.
    const head = ["# Summary of `orders`", "", "- Accepted by: Ada", `- Accepted on: ${DAY}`, `- Made from the digest: ${printOf(project)}`, `- ${words.SUMMARY_NOTE}`, ""];
    const planted = (text: string): void => fs.writeFileSync(summaryFile(project.root), withMark("summary-orders", [...head, text, ""].join("\n"))!);
    planted(TEXT);
    expect((await digest("discard", "orders", project.root)).stdout).toContain(TEXT);
    planted("PLANTED \u001b[2J\u202etext.");
    const outs = [shown, status];
    for (const what of ["accept", "discard"]) {
      const r = await digest(what, "orders", project.root);
      expect([r.status, r.stderr]).toEqual([refused, `${words.hiddenSummaries(false, ["orders.summary.md"])}\n`]);
      outs.push(r);
    }
    // eslint-disable-next-line no-control-regex
    for (const r of outs) expect(r.stdout + r.stderr).not.toMatch(/[\u001b\u202e]|PLANTED/);
  });

  it("an accepted summary that names a path closed since: status and the build say so, and discard removes it without showing it", async () => {
    const project = await built();
    const hash = accept(project, "It starts tools/loose.ts first.");
    writeIntake(project.root, { mustNotOpen: ["tools/**"] });
    const why = words.hiddenSummaries(true, ["orders.summary.md"]);
    const build = await digest("build", project.root);
    expect([build.status, build.stdout.split("\n").includes(why)]).toEqual([done, true]);
    expect(await lineOf(project.root)).toBe(`  The orders (orders): up to date (2 files, built ${DAY}). ${why} To remove it: dp digest discard orders`);
    const not = await digest("accept", "orders", project.root);
    expect([not.status, not.stdout, not.stderr]).toEqual([refused, "", `${why}\n`]);
    const shown = await digest("discard", "orders", project.root);
    expect([shown.status, shown.stdout]).toEqual([refused, `Summary of The orders (orders):\n  ${why}\n`]);
    for (const r of [build, not, shown]) expect(r.stdout + r.stderr).not.toContain("loose");
    expect((await digest("discard", "orders", project.root, "--yes", "0".repeat(64))).stderr).toBe(`${words.SUMMARY_OTHER}\n`);
    const gone = await digest("discard", "orders", project.root, "--yes", short(hash));
    expect([gone.status, gone.stdout, fs.existsSync(summaryFile(project.root))]).toEqual([done, `${words.summaryDiscarded("accepted", "orders.summary.md")}\n`, false]);
  });

  it("no such part, no summary, a digest that cannot be shown: a sentence and 1; no model: 2", async () => {
    const project = await built();
    const hash = propose(project);
    for (const what of ["accept", "discard"]) {
      const said = async (id: string): Promise<unknown[]> => {
        const r = await digest(what, id, project.root, "--yes", hash);
        return [r.status, r.stdout, r.stderr];
      };
      expect(await said("nope")).toEqual([refused, "", `${words.noSuchPart("nope")}\n`]);
      expect(await said("billing")).toEqual([refused, "", `${words.SUMMARY_NONE}\n`]);
      writeIntake(project.root, { mustNotOpen: ["src/api/billing/**"] });
      expect(await said("orders")).toEqual([refused, "", `${words.SUMMARY_CLOSED}\n`]);
      writeIntake(project.root, {});
      expect((await digest(what, "orders", tmpDir())).status).toBe(noModel);
    }
    expect([readProposal(project.root, "orders")!.text, fs.existsSync(summaryFile(project.root))]).toEqual([TEXT, false]);
  });
});

describe("on a terminal", () => {
  const real = { stdin: Object.getOwnPropertyDescriptor(process, "stdin")!, isTTY: Object.getOwnPropertyDescriptor(process.stdout, "isTTY") };
  afterEach(() => {
    Object.defineProperty(process, "stdin", real.stdin);
    if (real.isTTY) Object.defineProperty(process.stdout, "isTTY", real.isTTY);
    else Reflect.deleteProperty(process.stdout, "isTTY");
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  /** What happens between the question and the answer: once. */
  let meanwhile: (() => unknown) | null = null;
  /** Runs the command in this process with a person who types `typed` once they are asked; `sees`: what is printed goes to the terminal too. */
  async function typing(typed: string, sees: boolean, ...args: string[]): Promise<{ out: string; asked: string; code: typeof process.exitCode }> {
    const keys = Object.assign(new PassThrough(), { isTTY: true });
    Object.defineProperty(process, "stdin", { configurable: true, get: () => keys });
    Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: sees });
    const [out, asked]: [string[], string[]] = [[], []];
    vi.spyOn(process.stdout, "write").mockImplementation((s) => (out.push(String(s)), true));
    vi.spyOn(console, "log").mockImplementation((s) => void out.push(String(s)));
    vi.spyOn(console, "error").mockImplementation((s) => void out.push(String(s)));
    vi.spyOn(process.stderr, "write").mockImplementation((s) => {
      asked.push(String(s));
      if (String(s).includes("[y/N]")) {
        meanwhile?.();
        meanwhile = null;
        keys.write(`${typed}\n`);
      }
      return true;
    });
    process.exitCode = undefined;
    await program().parseAsync(["digest", ...args], { from: "user" });
    const code = process.exitCode;
    process.exitCode = undefined;
    vi.restoreAllMocks();
    return { out: out.join("\n"), asked: asked.join(""), code };
  }

  it("asks after the summary is shown: a yes does it, anything else changes nothing", async () => {
    const project = await built();
    propose(project);
    const no = await typing("n", true, "accept", "orders", project.root);
    expect([no.code, no.asked.includes(words.ACCEPT_IT), no.out.includes(TEXT)]).toEqual([refused, true, true]);
    expect(no.out).toContain("Nothing was changed.");
    expect(readProposal(project.root, "orders")).not.toBeNull();
    const yes = await typing("y", true, "accept", "orders", project.root);
    expect([yes.code, readAccepted(digestsDir(project.root), "orders")!.text]).toEqual([undefined, TEXT]);
    const gone = await typing("yes", true, "discard", "orders", project.root);
    expect(gone.asked).toContain(words.discardIt(false));
    expect([gone.code, fs.existsSync(summaryFile(project.root))]).toEqual([undefined, false]);
  });

  it("a yes is for the summary that was shown: one that is written before the answer is not accepted", async () => {
    const project = await built();
    propose(project);
    meanwhile = () => propose(project, { text: "Written meanwhile." });
    const r = await typing("y", true, "accept", "orders", project.root);
    expect([r.code, r.out.includes(words.SUMMARY_OTHER)]).toEqual([refused, true]);
    expect([readProposal(project.root, "orders")!.text, fs.existsSync(summaryFile(project.root))]).toEqual(["Written meanwhile.", false]);
  });

  it("does not ask when the summary went somewhere else than to the terminal", async () => {
    const project = await built();
    propose(project);
    const r = await typing("y", false, "accept", "orders", project.root);
    expect([r.code, r.asked]).toEqual([refused, ""]);
    expect(readProposal(project.root, "orders")).not.toBeNull();
  });
});

const says = (text: string, id: string): string => citedAnswer([{ text, cites: [{ kind: "fact", ref: `digest:${id}:1` }] }]);
const dotDp = (root: string): Record<string, string> => holds(path.join(root, ".dp"), true);

describe("dp digest build --summary", { timeout: 60_000 }, () => {
  it("is for exactly one container or component, which is said before anything is read", async () => {
    // Not even a model is looked for: that would end with 2.
    const nowhere = tmpDir();
    for (const [args, why] of [
      [["--summary"], words.SUMMARY_OF_ONE],
      [["--summary", "--level", "c3"], words.SUMMARY_OF_ONE],
      [["--summary", "--container", "api", "--component", "orders"], words.ONE_CHOICE],
      [["--yes-send"], words.SEND_WHAT],
      [["--yes-send", "--component", "orders"], words.SEND_WHAT],
    ] as const) {
      const r = await digest("build", nowhere, ...args);
      expect([r.status, r.stdout, r.stderr], args.join(" ")).toEqual([refused, "", `${why}\n`]);
    }
    const { root } = shop();
    const before = holds(root, true);
    for (const [args, why] of [
      [["--component", "api"], '"api" is a container, not a component. Name it with --container.'],
      [["--container", "shop"], '"shop" is a software system, not a container.'],
      [["--component", "nope"], words.noSuchPart("nope")],
    ] as const) {
      const r = await digest("build", root, "--summary", "--yes-send", ...args);
      expect([r.status, r.stdout, r.stderr], args.join(" ")).toEqual([refused, "", `${why}\n`]);
    }
    expect(holds(root, true)).toEqual(before);
  });

  it("without --yes-send builds as ever, shows what dp bmo run would show, and writes nothing more", async () => {
    const { root } = shop();
    const args = ["--component", "orders"];
    const plain = await digest("build", root, ...args);
    const before = holds(root, true);
    const r = await digest("build", root, ...args, "--summary");
    expect([r.status, r.stdout]).toEqual([refused, plain.stdout.replace("Built:", "Unchanged:")]);
    expect(holds(root, true)).toEqual(before);

    const same = await dp("bmo", "run", "digest-summary", root, "--element", "orders");
    expect(r.stderr).toContain("BMO task digest-summary (template digest-summary@1");
    expect(same.stderr).toContain("Nothing was written. Run the same command with --yes-send");
    // The digest was written, so only the prompt was not. And this command has no --show-prompt.
    const other = `(dp bmo run digest-summary ${root} --element orders --show-prompt`;
    expect(r.stderr).toBe(same.stderr.replace("Nothing was written.", "No prompt was written.").replace("(--show-prompt", other));
  });

  it("with a container it asks about that container alone, and a hand-off is written, read and kept", async () => {
    const { root } = shop();
    const wrote = await digest("build", root, "--container", "api", "--summary", "--yes-send");
    expect(wrote.status, wrote.stderr).toBe(done);
    expect(wrote.stdout).toMatch(/^Built:\n {2}The api \(api\)\n/);
    expect(wrote.stdout.endsWith(`${words.WHERE}\n${BMO_HANDOFF_INSTRUCTION}\n`)).toBe(true);
    expect(wrote.stderr.match(/BMO task digest-summary/g)).toHaveLength(1);
    expect(fs.readFileSync(path.join(bmoHandoffDir(root), "prompt.md"), "utf-8")).toContain("### The digest of the container `The api` (`api`), up to date");

    // The reply is read with the command that was printed.
    const command = /The reply is read with: dp (.*)\n/.exec(wrote.stderr)![1]!;
    expect(command).toBe(`bmo run digest-summary ${root} --element api --read-result`);
    const reply = (text: string): Promise<Out> => {
      fs.writeFileSync(path.join(bmoHandoffDir(root), "result.json"), says(text, "api"));
      return dp(...command.split(" "));
    };
    const not = await reply(`The password = "${SECRET}" is there.`);
    expect([not.stderr.includes(words.SUMMARY_SECRET), not.stderr.includes("dp digest accept")], not.stderr).toEqual([true, false]);
    const read = await reply(TEXT);
    expect([read.status, read.stdout.includes(TEXT)], read.stderr).toEqual([done, true]);
    expect(read.stderr).toContain(`${words.SUMMARY_KEPT} ${words.lookAndAccept(`dp digest accept api ${root}`)}\n`);
    expect([readProposal(root, "api")!.text, readProposal(root, "orders")]).toEqual([TEXT, null]);

    // An answer that dp cannot tell to be the agent's own, as after the project was moved: the same command reads it.
    const at = path.join(bmoHandoffDir(root), "handoff.json");
    const { taken: _, ...manifest } = JSON.parse(fs.readFileSync(at, "utf-8"));
    fs.writeFileSync(at, JSON.stringify({ ...manifest, seal: "0".repeat(64) }));
    const asked = await digest("build", root, "--container", "api", "--summary", "--yes-send");
    expect([asked.status, asked.stderr.includes(`Read it with dp ${command}, or delete the file.`)], asked.stderr).toEqual([refused, true]);
  });

  it("a reply that is read when the code has changed is kept, and what is shown before it is accepted says that it is out of date", async () => {
    const { root } = shop();
    const args = ["bmo", "run", "digest-summary", root, "--element", "orders"];
    expect((await digest("build", root, "--component", "orders", "--summary", "--yes-send")).status).toBe(done);
    fs.writeFileSync(path.join(bmoHandoffDir(root), "result.json"), says(TEXT, "orders"));
    write(root, { "src/api/orders/place.ts": "export function placeOrder() {}\n" });
    const read = await dp(...args, "--read-result");
    expect([read.status, read.stdout.includes(TEXT), read.stderr.includes(words.SUMMARY_KEPT)], read.stderr).toEqual([done, true, true]);
    expect((await digest("accept", "orders", root)).stdout).toContain(`${words.SUMMARY_OLD_CODE}\n`);
    // A new one is refused, with what to type.
    const no = await dp(...args);
    expect([no.status, no.stderr]).toEqual([1, `${words.notToSummarise("The orders", "changed")} ${words.DIGEST_COMMANDS}\n`]);
  });

  it("the command that reads the reply names the code folder that was given", async () => {
    const project = shop({ apart: true });
    const code = project.codeRoot!;
    const r = await digest("build", project.root, "--component", "orders", "--summary", "--yes-send", "--code-root", code);
    expect(r.stderr, r.stdout).toContain(`dp bmo run digest-summary ${project.root} --element orders --code-root ${code} --read-result\n`);
  });

  it("names a command that has the option which shows what was left out, and that command does", async () => {
    const { root } = shop();
    const r = await digest("build", root, "--component", "orders", "--summary");
    const [, command] = /^Left out of the prompt: \d+ \(dp (.*) shows the manifest\)\.$/m.exec(r.stderr) ?? [];
    expect(command, r.stderr).toBe(`bmo run digest-summary ${root} --element orders --show-prompt`);
    const shown = await dp(...command!.split(" "));
    expect(shown.stderr).toContain("--- user ---");
    expect(shown.stderr).toMatch(/^Left out of the prompt: \d+ \(--show-prompt shows the manifest\)\.$/m);
  });

  it("makes no prompt when the build of that part was refused, also when an older digest would do", async () => {
    const project = await built();
    // The text of a digest that somebody replaced: the record beside it is still good, so BMO could be asked.
    fs.writeFileSync(path.join(digestsDir(project.root), "orders.md"), "# My own notes\n");
    const r = await digest("build", project.root, "--component", "orders", "--summary", "--yes-send");
    expect([r.status, r.stderr]).toEqual([refused, `${words.NOT_ASKED}\n`]);
    expect(r.stdout).toContain(`Refused:\n  The orders (orders): ${words.NOT_DPS}\n`);
    expect(fs.existsSync(bmoHandoffDir(project.root))).toBe(false);
    expect((await dp("bmo", "run", "digest-summary", project.root, "--element", "orders", "--yes-send")).status).toBe(done);
  });

  it("names the command that takes a role where a role has a list", async () => {
    const project = await built();
    saveRoles(
      project.root,
      presetRoles().map((r) => ({ ...r, cannotSee: r.id === "viewer" ? ["Access: Secret"] : [] })),
      null,
    );
    const r = await digest("build", project.root, "--component", "orders", "--summary", "--yes-send");
    expect(r.status).toBe(refused);
    expect(r.stderr).toContain(`dp bmo run digest-summary ${project.root} --element orders --as ROLE`);
    expect(fs.existsSync(bmoHandoffDir(project.root))).toBe(false);
  });

  it("no model: 2", async () => {
    expect((await digest("build", tmpDir(), "--component", "orders", "--summary")).status).toBe(noModel);
  });

  describe("with an LLM on this computer", () => {
    let server: http.Server | null = null;
    afterEach(() => {
      server?.close();
      server = null;
    });

    it("sends nothing without --yes-send, and with it one prompt, whose answer waits for the person", async () => {
      const project = await built();
      const prompts: string[] = [];
      server = http.createServer((req, res) => {
        let raw = "";
        req.on("data", (d) => (raw += d));
        req.on("end", () => {
          res.setHeader("content-type", "application/json");
          // What dp asks of the model's window holds only its name.
          if (req.url === "/api/show") return void res.end("{}");
          prompts.push(raw);
          res.end(JSON.stringify({ model: "llama3", message: { role: "assistant", content: says(TEXT, "orders") }, done: true, done_reason: "stop", prompt_eval_count: 99_999, eval_count: 12 }));
        });
      });
      await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      expect((await dp("bmo", "set", project.root, "--backend", "direct", "--provider", "ollama", "--model", "llama3", "--endpoint", endpoint)).status).toBe(0);
      const args = ["build", project.root, "--component", "orders", "--summary"];

      const before = dotDp(project.root);
      const shown = await digest(...args);
      expect([shown.status, prompts.length], shown.stderr).toEqual([refused, 0]);
      expect(shown.stderr).toContain("Nothing was sent. Run the same command with --yes-send");
      expect(dotDp(project.root)).toEqual(before);

      const sent = await digest(...args, "--yes-send");
      expect([sent.status, prompts.length], sent.stderr).toEqual([done, 1]);
      expect(sent.stdout).toContain(TEXT);
      expect(sent.stderr).toContain(words.lookAndAccept(`dp digest accept orders ${project.root}`));
      expect(readProposal(project.root, "orders")).toMatchObject({ text: TEXT, model: "llama3" });
      expect(fs.existsSync(summaryFile(project.root))).toBe(false);
    });
  });
});

it("a part without code has no digest, so no summary can be asked for", { timeout: 60_000 }, async () => {
  const project = await built();
  project.edit((ws) => ops.createElement(ws, { kind: "component", id: "empty", name: "Empty", parentId: "api" }));
  const r = await digest("build", project.root, "--component", "empty", "--summary");
  expect([r.status, r.stderr]).toEqual([refused, `${words.NOT_ASKED}\n`]);
  expect(r.stdout).toContain(words.NO_CODE_PATHS);
});

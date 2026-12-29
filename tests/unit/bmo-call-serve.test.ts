/** The prompt of an observed call in BMO's hand-off folder and `dp serve` as a real program (Wave 29): it goes when a server starts and when it stops, in every project of a hub too; the prompt of another task stays, and what runs beside a server deletes nothing. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { agentAnswers, atEnd, CALL, callPlace, filesIn, OTHER, OTHER_ANSWER, PAY, textIn, writtenBy } from "./observedCallFixture.js";
import { tmpDir, writeAcceptedSettings } from "./helpers.js";

/** Each server takes some seconds to start, and longer on a busy computer. */
const LONG = 90_000;

interface Ended {
  code: number | null;
  out: string;
  err: string;
}

/** `dp` from source. Its key folder is that of the tests (setupEnv.ts), never the person's. */
function dp(...args: string[]) {
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  atEnd(() => child.kill("SIGKILL"));
  const said = { out: "", err: "" };
  child.stdout.on("data", (b: Buffer) => (said.out += b.toString("utf-8")));
  child.stderr.on("data", (b: Buffer) => (said.err += b.toString("utf-8")));
  const ended = new Promise<Ended>((resolve) => child.on("close", (code) => resolve({ code, ...said })));
  return { child, said, ended };
}

/** A port that nothing listens on now. */
async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const { port } = s.address() as AddressInfo;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

/** `dp serve`, once it says that it listens. */
async function serve(dir: string, ...more: string[]) {
  const port = await freePort();
  const { child, said, ended } = dp("serve", dir, "--no-open", "--port", String(port), ...more);
  await vi.waitUntil(() => said.out.includes("Ctrl+C to stop"), { timeout: 45_000, interval: 50 }).catch(() => expect.fail(JSON.stringify(said)));
  const url = `http://127.0.0.1:${port}`;
  return {
    port,
    async api(method: string, at: string, body?: unknown): Promise<any> {
      const r = await fetch(url + at, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await r.text();
      expect(r.status, `${method} ${at}: ${text.slice(0, 400)}`).toBe(200);
      return JSON.parse(text);
    },
    ended,
    stop(signal: NodeJS.Signals): Promise<Ended> {
      child.kill(signal);
      return ended;
    },
  };
}

/** Send one call through a point of this server, and preview and write the prompt about it. */
async function askedAbout(s: Awaited<ReturnType<typeof serve>>): Promise<void> {
  const { url } = await s.api("POST", "/api/testing/points", { relationshipId: PAY });
  await (await fetch(`${url}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"customer":"Jo Example"}' })).arrayBuffer();
  const { hash } = await s.api("POST", "/api/bmo/preview", { ...CALL, route: "handoff" });
  await s.api("POST", "/api/bmo/handoff", { ...CALL, hash });
}

describe("dp serve", () => {
  it(
    "takes a prompt that was left there away when it starts and one of its own when it stops, and nothing that runs beside it does",
    async () => {
      const { dir, folder, c, testing } = await callPlace();
      await writtenBy(c);
      agentAnswers(folder);
      await testing.close();

      const s = await serve(dir);
      // Nobody has read that answer, but the run log it is about ended with the server before.
      expect(filesIn(folder)).toEqual([]);
      await askedAbout(s);
      agentAnswers(folder);
      const held = textIn(folder);
      expect(held).toContain("Jo Example");

      const site = path.join(tmpDir(), "site");
      const [check, site1, taken, looking] = await Promise.all([
        dp("check", dir).ended,
        dp("export", "html", dir, "--out", site, "--yes").ended,
        dp("serve", dir, "--no-open", "--port", String(s.port)).ended,
        serve(dir, "--read-only"),
      ]);
      expect([check.code, check.err]).toEqual([0, ""]);
      expect(site1.code, site1.err).toBe(0);
      expect(textIn(site)).not.toContain("Jo Example");
      expect([taken.code, taken.err], taken.out).toEqual([1, expect.stringContaining(`Port ${s.port} is already in use.`)]);
      expect((await looking.stop("SIGTERM")).code).toBe(0);
      expect(textIn(folder)).toBe(held);

      const end = await s.stop("SIGHUP"); // the terminal's window is closed
      expect([end.code, end.err]).toEqual([0, ""]);
      expect(filesIn(folder)).toEqual([]);
    },
    LONG,
  );

  it(
    "of a hub does so in each of its projects, and leaves the prompt of another task with its answer",
    async () => {
      const one = await callPlace();
      await writtenBy(one.c);
      const other = await callPlace();
      await writtenBy(other.c, OTHER);
      agentAnswers(other.folder, OTHER_ANSWER);
      const dir = path.join(tmpDir(), "hub");
      copyDemoHub(dir);
      const { hub } = createHubApp(dir);
      const roots = hub.entries().map((e) => e.root);
      await hub.close();
      const [asked, stays] = roots.map(bmoHandoffDir) as [string, string];
      expect(stays).toBeTruthy();
      const put = (from: string, to: string): void => fs.cpSync(from, to, { recursive: true });
      put(one.folder, asked);
      put(other.folder, stays);
      const held = textIn(other.folder);

      const s = await serve(dir, "--hub");
      expect([filesIn(asked), textIn(stays)]).toEqual([[], held]);
      // As one that this server wrote.
      put(one.folder, asked);
      expect((await s.stop("SIGINT")).code).toBe(0);
      expect([filesIn(asked), textIn(stays)]).toEqual([[], held]);
    },
    LONG,
  );

  it.each(["SIGTERM", "SIGHUP"] as const)(
    "that stops with %s while the command answers about a call ends the command and leaves none of its files",
    async (signal) => {
      const { dir, folder, testing } = await callPlace();
      await testing.close();
      const began = path.join(tmpDir(), "began");
      const js = `const fs=require("fs");fs.writeFileSync(${JSON.stringify(began + ".part")},String(process.pid));fs.renameSync(${JSON.stringify(began + ".part")},${JSON.stringify(began)});setInterval(()=>{},1000);`;
      writeAcceptedSettings(dir, { enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } });
      const s = await serve(dir);
      const { url } = await s.api("POST", "/api/testing/points", { relationshipId: PAY });
      await (await fetch(`${url}/api/payments`, { method: "POST", body: "Jo Example" })).arrayBuffer();
      const { hash } = await s.api("POST", "/api/bmo/preview", CALL);
      const run = s.api("POST", "/api/bmo/run", { ...CALL, hash }).catch(() => "ended");
      await vi.waitUntil(() => fs.existsSync(began), { timeout: 15_000 });
      expect(textIn(folder)).toContain("Jo Example");
      await s.stop(signal);
      expect(await run).toBe("ended");
      expect(filesIn(folder)).toEqual([]);
      const pid = Number(fs.readFileSync(began, "utf-8"));
      await vi.waitUntil(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      });
    },
    LONG,
  );
});

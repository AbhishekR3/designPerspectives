/** The export from the app on a real `dp serve` (Wave 38b): over real connections, one that ends after the answer and one that ends before it, and nothing left in the temporary folder when dp is stopped, while an export is made and while one waits. */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportHtml } from "../../src/export/exportHtml.js";
import type { ExportMade } from "../../src/shared/types.js";
import { sha256 } from "./exportPageFixture.js";
import { demoDir, tmpDir } from "./helpers.js";

/** Each server takes some seconds to start, and longer on a busy computer. */
const LONG = 90_000;

const atEnd: (() => void)[] = [];
afterEach(() => {
  for (const end of atEnd.splice(0)) end();
});

async function freePort(): Promise<number> {
  const s = http.createServer();
  await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", resolve));
  const { port } = s.address() as AddressInfo;
  await new Promise((resolve) => s.close(resolve));
  return port;
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  bytes: Buffer;
}

/** `dp serve` from source with a temporary folder of its own, once it listens. */
async function serve(dir: string, ...more: string[]) {
  const tmp = path.join(tmpDir(), "tmp");
  fs.mkdirSync(tmp);
  const port = await freePort();
  const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "serve", dir, "--no-open", "--port", String(port), ...more], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, TMPDIR: tmp },
  });
  atEnd.push(() => child.kill("SIGKILL"));
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => (said += b.toString("utf-8")));
  const ended = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
  await vi.waitUntil(() => said.includes("Ctrl+C to stop"), { timeout: 45_000, interval: 50 }).catch(() => expect.fail(said));

  /** One request on a connection of its own, which ends with the answer. `request`: to end it before that. */
  const post = (at: string, body: object): { answer: Promise<Answer>; request: http.ClientRequest } => {
    const request = http.request({ host: "127.0.0.1", port, path: at, method: "POST", agent: false, headers: { "Content-Type": "application/json", "X-DP-Local": "1", Connection: "close" } });
    const answer = new Promise<Answer>((resolve, reject) => {
      request.on("error", reject);
      request.on("response", (r) => {
        const parts: Buffer[] = [];
        r.on("data", (b: Buffer) => parts.push(b));
        r.on("error", reject);
        r.on("end", () => resolve({ status: r.statusCode!, headers: r.headers, bytes: Buffer.concat(parts) }));
      });
    });
    answer.catch(() => {}); // a test that needs it waits for it itself
    request.end(JSON.stringify(body));
    return { answer, request };
  };
  return {
    port,
    post,
    ended,
    said: () => said,
    kill: (signal: NodeJS.Signals) => child.kill(signal),
    async made(ask: object = {}): Promise<ExportMade> {
      const { status, bytes } = await post("/api/export", ask).answer;
      expect(status, bytes.toString("utf-8", 0, 400)).toBe(200);
      return JSON.parse(bytes.toString("utf-8"));
    },
    /** The folders of exports. (The loader of the source has one of its own there.) */
    folders: () => fs.readdirSync(tmp).filter((name) => name.startsWith("dp-export-page-")),
    /** The process that makes an export now, or null. */
    maker(): number | null {
      const { stdout } = spawnSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf-8" });
      const line = stdout.split("\n").find((l) => l.trim().split(/\s+/)[1] === String(child.pid) && l.includes("exportProcess"));
      return line === undefined ? null : Number(line.trim().split(/\s+/)[0]);
    },
  };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = (pid: number) => vi.waitUntil(() => !alive(pid), { timeout: 5000, interval: 20 });

/** Ask for an export, and go on as soon as its process runs. It takes a second at least, and `answer` shows that it was not over yet. */
async function making(s: Awaited<ReturnType<typeof serve>>): Promise<{ pid: number; answer: Promise<Answer>; request: http.ClientRequest }> {
  const { answer, request } = s.post("/api/export", {});
  const pid = await vi.waitUntil(() => s.folders().length > 0 && s.maker(), { timeout: 20_000, interval: 10 });
  return { pid, answer, request };
}

describe("dp serve", () => {
  it(
    "gives the page on another connection than the one that asked for it, and ends the making when the browser goes away",
    async () => {
      const dir = demoDir();
      const s = await serve(dir);
      const { hash } = await s.made({ without: ["costs"] });
      const file = await s.post("/api/export/file", { hash, allow: [] }).answer;
      expect(file.status).toBe(200);
      expect(sha256(file.bytes)).toBe(hash);
      const command = await exportHtml({ root: dir, out: path.join(tmpDir(), "snapshot.html"), singleFile: true, without: ["costs"] });
      expect(file.bytes.equals(command.single!.page)).toBe(true);
      expect(s.folders()).toEqual([]);

      const { pid, request, answer } = await making(s);
      request.destroy();
      await expect(answer).rejects.toThrow();
      await gone(pid);
      await vi.waitUntil(() => s.folders().length === 0, { timeout: 5000, interval: 20 });
      // Nothing holds up the next one.
      await s.made();
      expect(s.folders()).toHaveLength(1);
      s.kill("SIGHUP"); // the terminal's window is closed
      expect(await s.ended, s.said()).toBe(0);
      expect(s.folders()).toEqual([]);
    },
    LONG,
  );

  it.each(["SIGINT", "SIGTERM"] as const)(
    "stopped with %s while an export is made: the process ends with dp, and its folder goes",
    async (signal) => {
      const s = await serve(demoDir());
      const { pid, answer } = await making(s);
      s.kill(signal);
      expect(await s.ended, s.said()).toBe(0);
      expect(s.folders()).toEqual([]);
      await gone(pid);
      expect(s.folders()).toEqual([]);
      expect((await answer.catch(() => null))?.status).not.toBe(200);
    },
    LONG,
  );

  it.each(["SIGINT", "SIGTERM"] as const)(
    "stopped with %s while an export waits for its download: its folder goes",
    async (signal) => {
      const s = await serve(demoDir());
      await s.made();
      expect(s.folders()).toHaveLength(1);
      s.kill(signal);
      expect(await s.ended, s.said()).toBe(0);
      expect(s.folders()).toEqual([]);
    },
    LONG,
  );

  it(
    "killed while an export is made, so that it cannot clear up: the process takes the folder away at its end",
    async () => {
      const s = await serve(demoDir());
      const { pid } = await making(s);
      s.kill("SIGKILL");
      await s.ended;
      await vi.waitUntil(() => !alive(pid), { timeout: 30_000, interval: 50 });
      expect(s.folders()).toEqual([]);
    },
    LONG,
  );

  it(
    "that answers another host name too makes no export",
    async () => {
      const s = await serve(demoDir(), "--allow-host", "dp.example.org");
      const { status, bytes } = await s.post("/api/export", {}).answer;
      expect([status, bytes.toString("utf-8")]).toEqual([403, expect.stringContaining("while dp serve answers that computer alone")]);
      const state = (await (await fetch(`http://127.0.0.1:${s.port}/api/state`)).json()) as { can: { exportHere: boolean } };
      expect(state.can.exportHere).toBe(false);
      s.kill("SIGTERM");
      expect(await s.ended).toBe(0);
    },
    LONG,
  );
});

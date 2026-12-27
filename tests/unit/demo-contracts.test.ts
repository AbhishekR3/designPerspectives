/** The demo's contracts (Wave 13): both are checked on the main model, and the sample draft's planned edit breaks the one the Notification Service reads. */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initProject } from "../../src/core/project.js";
import { createApp } from "../../src/server/app.js";
import type { ContractsResponse } from "../../src/shared/types.js";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DRAFT = { "X-DP-Model": "draft:tell-customers-when-a-payment-is-held", "X-DP-Compare": "base" };

describe("the demo's contracts", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-contracts-"));
    initProject(dir, { demo: true });
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const get = async <T>(url: string, headers: Record<string, string> = {}): Promise<T> => (await (await createApp(dir).request(url, { headers })).json()) as T;
  const uses = (r: ContractsResponse) => r.contracts.flatMap((c) => c.items.map((i) => [i.consumer.name, i.what, i.state]));

  it("main has both contracts, each use checked and nothing open", async () => {
    const r = await get<ContractsResponse>("/api/contracts");
    expect(uses(r)).toEqual([
      ["Single-Page Application", "POST /api/payments", "same"],
      ["Single-Page Application", "GET /api/payments/{id}", "same"],
      ["Event Listener", "payment.outcomes", "same"],
    ]);
    expect(r.contracts.flatMap((c) => c.problems)).toEqual([]);
    expect(r.contracts.flatMap((c) => c.items).filter((i) => i.finding)).toEqual([]);
  });

  it("dp contracts exits 0 with --fail-on any", () => {
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "contracts", dir, "--fail-on", "any"], { cwd: REPO, encoding: "utf-8" });
    expect(out).toContain("2 contracts, 3 uses: 3 as checked.");
  });

  it("the sample draft breaks the message and names who reads it", async () => {
    const r = await get<ContractsResponse>("/api/contracts", DRAFT);
    const listener = r.contracts.flatMap((c) => c.items).find((i) => i.consumer.name === "Event Listener")!;
    expect(listener.state).toBe("breaking");
    expect(listener.changes).toEqual([{ kind: "removed-field", part: "message", path: "type", before: "string" }]);
    const changes = await get<{ consumersToTell: { producer: string; consumers: { name: string }[] }[] }>("/api/changes", DRAFT);
    expect(changes.consumersToTell.map((c) => [c.producer, c.consumers.map((x) => x.name)])).toEqual([["Payments Service", ["Event Listener"]]]);
  });
});

/** An observed call for the tests of "Send this call to BMO" (Wave 29): made-up ones, and a server with a real one in its run log. */

import fs from "node:fs";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import type { CallSeen } from "../../src/assistant/observedCall.js";
import type { BmoEnv, Selectors } from "../../src/assistant/runTask.js";
import { DiskCode } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { Project } from "../../src/core/project.js";
import { buildApp } from "../../src/server/app.js";
import { Client, demoDir, ok, ROLE_USERS, writeAcceptedSettings, writeTestUsers } from "./helpers.js";
import { startStandIn } from "./standInService.js";

export const PAY = "single-page-application--payments-controller";
export const CALL: Selectors = { task: "explain", call: "c1" };
export const HANDOFF = { ...CALL, route: "handoff" };

export function seen(body: string, reply: string | null = '{"error":"no"}', o: Partial<CallSeen> = {}): CallSeen {
  const headers: [string, string][] = [["content-type", "application/json"]];
  return {
    id: "c1",
    relationshipId: PAY,
    request: { method: "POST", path: "/api/payments", headers, body, bodyKind: "json", bytes: Buffer.byteLength(body), masked: [] },
    response: reply === null ? null : { status: 422, headers, body: reply, bodyKind: "json", bytes: Buffer.byteLength(reply), masked: [] },
    ...o,
  };
}

export function envOf(dir: string, call: CallSeen | null): BmoEnv {
  const project = new Project(dir, null);
  const disk = new DiskCode(project.codeRoot);
  return { project, drafts: new Drafts(project), disk, view: { src: project, ref: "main", code: disk }, calls: (id) => (id === call?.id ? call : null) };
}

const open: (() => Promise<unknown>)[] = [];
/** For `afterEach`: what `app` started. */
export async function closeApps(): Promise<void> {
  for (const f of open.splice(0).reverse()) await f();
}

/** An answer about the call of `app` that dp takes. */
export const ANSWER = citedAnswer([{ text: "The reply was a success.", cites: [{ kind: "call", ref: "reply", lines: "1", quote: "HTTP 200" }] }]);

/** A server with one call "c1" in its run log. */
export async function app(o: { users?: true; bmo?: Record<string, unknown>; backend?: Parameters<typeof buildApp>[1] } = {}) {
  const target = await startStandIn();
  open.push(() => target.close());
  const dir = demoDir();
  await ok(new Client(dir, {}, buildApp(dir).app).patch("/api/elements/payments-service", { runUrl: target.url }));
  if (o.users) writeTestUsers(dir, ROLE_USERS);
  if (o.bmo) writeAcceptedSettings(dir, o.bmo);
  const built = buildApp(dir, o.backend ?? {});
  open.push(() => built.ctx.testing.close());
  const c = new Client(dir, {}, built.app);
  const { testing } = built.ctx;
  const { url } = await testing.openPoint(PAY);
  const call = async (body: string): Promise<void> => {
    await (await fetch(`${url}/api/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body })).text();
    for (let i = 0; i < 100 && testing.state().calls.at(-1)?.state !== "done"; i++) await new Promise((r) => setTimeout(r, 10));
  };
  await call(JSON.stringify({ customer: "Jo Example", password: "hunter2-hunter2" }));
  return { c, dir, testing, call, url, folder: bmoHandoffDir(dir) };
}

/** BMO settings (`o.bmo`) whose command is Node.js with this script, started in the hand-off folder. */
export const program = (js: string) => ({ enabled: true, backend: "command", command: { argv: [process.execPath, "-e", js] } });

export const filesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);

/** Write the hand-off of a request; its hash. */
export async function written(c: Client, sel: Selectors = CALL): Promise<string> {
  const { hash } = await ok(c.post("/api/bmo/preview", { ...sel, route: "handoff" }));
  await ok(c.post("/api/bmo/handoff", { ...sel, hash }));
  return hash;
}

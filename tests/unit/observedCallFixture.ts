/** Test fixture: the demo project with an intercept point in front of a stand-in service, calls that really went through it, and what BMO leaves on disk when it is asked about one ("Send this call to BMO"). */

import fs from "node:fs";
import path from "node:path";
import { afterEach, vi } from "vitest";
import { citedAnswer } from "../../src/assistant/fakeBackend.js";
import { bmoHandoffDir } from "../../src/assistant/handoffBackend.js";
import { runsDir } from "../../src/assistant/providerBackend.js";
import { buildApp, type AppOptions } from "../../src/server/app.js";
import { Client, demoDir, ok, writeAcceptedSettings, writeTestUsers, type TestUser } from "./helpers.js";
import { startStandIn, type StandIn } from "./standInService.js";

/** The line that the intercept point is on. */
export const PAY = "single-page-application--payments-controller";
/** What a request about the first call of the run log says. */
export const CALL = { task: "explain", call: "c1" };
/** A request that is about no call. */
export const OTHER = { task: "explain", element: "database", lens: "architect" };
/** An answer whose one statement cites a line that every reply of the stand-in has. */
export const ANSWER = citedAnswer([{ text: "The reply was a success.", cites: [{ kind: "call", ref: "reply", lines: "1", quote: "HTTP 200" }] }]);
/** An answer about `OTHER`. */
export const OTHER_ANSWER = citedAnswer([{ text: "It keeps the data.", cites: [{ kind: "model", ref: "database" }] }]);

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
/** Do this when the test ends, the last one first. */
export const atEnd = (f: () => unknown): void => void cleanup.push(f);

/** The files of a folder, or none when it is not there. */
export const filesIn = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
/** All text in a folder and the ones below it. */
export const textIn = (dir: string): string =>
  !fs.existsSync(dir)
    ? ""
    : fs
        .readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((e) => e.isFile())
        .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf-8"))
        .join("\n");

/** What a test sends through the point: an empty request says nothing but its path. The stand-in repeats a body in its reply, except on `/events`. */
export interface Sent {
  path?: string;
  query?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface CallPlace {
  dir: string;
  /** BMO's hand-off folder of this project. */
  folder: string;
  /** Nobody is signed in. */
  c: Client;
  target: StandIn;
  testing: ReturnType<typeof buildApp>["ctx"]["testing"];
  /** Send one call through the point and wait until the run log has its reply. */
  send(call: Sent): Promise<void>;
  /** What BMO keeps of its runs. */
  runs(): string;
}

/** The demo served in this process with one call, `c1`, in the run log. `bmo`: the BMO settings, as a person on this computer saved them. */
export async function callPlace(o: { users?: TestUser[]; bmo?: Record<string, unknown>; app?: AppOptions; first?: Sent } = {}): Promise<CallPlace> {
  const target = await startStandIn();
  atEnd(() => target.close());
  const dir = demoDir();
  await ok(new Client(dir).patch("/api/elements/payments-service", { runUrl: target.url }));
  if (o.users) writeTestUsers(dir, o.users);
  if (o.bmo) writeAcceptedSettings(dir, o.bmo);
  const { app, ctx } = buildApp(dir, o.app ?? {});
  const { testing } = ctx;
  atEnd(() => testing.close());
  const { url } = await testing.openPoint(PAY);
  const send = async ({ path: to = "/api/payments", query = "", headers = {}, body }: Sent): Promise<void> => {
    const before = testing.state().calls.length;
    const r = await fetch(`${url}${to}${query}`, { method: "POST", headers, ...(body === undefined ? {} : { body }) });
    await r.arrayBuffer();
    await vi.waitUntil(() => testing.state().calls.length > before && testing.state().calls.at(-1)!.state === "done");
  };
  await send(o.first ?? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customer: "Jo Example", amount: 12 }) });
  return { dir, folder: bmoHandoffDir(dir), c: new Client(dir, {}, app), target, testing, send, runs: () => textIn(runsDir(path.join(dir, ".dp"))) };
}

/** Preview a request for the hand-off and write its files. What the preview was. */
export async function writtenBy(c: Client, body: Record<string, unknown> = CALL): Promise<{ hash: string; user: string }> {
  const p = await ok(c.post("/api/bmo/preview", { ...body, route: "handoff" }));
  await ok(c.post("/api/bmo/handoff", { ...body, hash: p.hash }));
  return p;
}

/** The person's agent answers the prompt that lies in the folder: with its tag, when it asks for one. */
export function agentAnswers(folder: string, answer = ANSWER): void {
  const { tag } = JSON.parse(fs.readFileSync(path.join(folder, "handoff.json"), "utf-8")) as { tag?: string };
  fs.writeFileSync(path.join(folder, "result.json"), tag === undefined ? answer : JSON.stringify({ dp: tag, ...JSON.parse(answer) }));
}

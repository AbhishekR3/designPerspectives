// What the testing pages say about calls, settings and the first intercept point (Wave 29). Pure.

import type { TestCall, TestCallAct } from "../../../src/shared/types.js";
import { permissionWords } from "../common/permissionText.js";

/** A short word for what a call is doing. */
export const CALL_STATE_LABEL: Record<TestCall["state"], string> = {
  "held-request": "paused",
  "held-response": "paused at reply",
  forwarded: "waiting",
  done: "done",
  dropped: "dropped",
  replied: "answered by hand",
  passed: "passed",
  failed: "failed",
};

/** Why a message shows no body. One that went straight through is not kept, which is not the same as none; the call's note says so of the request or of the reply. */
export const noBodyText = (which: "request" | "reply", note: string | undefined): string =>
  (which === "request" ? /\brequest body (?:over [^;]*: |is )passed through/ : /\breply body over [^;]*: passed through|\bevent stream is passed through/).test(note ?? "")
    ? "The body was passed through, so dp does not have it."
    : "No body.";

export const isPaused = (c: TestCall) => c.state === "held-request" || c.state === "held-response";

/** One thing a person did with a call. With no name (sign-in off) only the acts that the state does not already say; else null. */
export function actText(act: TestCallAct): string | null {
  const by = act.by;
  switch (act.do) {
    case "paused":
      if (act.breakpoint) return by ? `Paused by a breakpoint ${by} set` : "Paused by a breakpoint";
      return by ? `Paused by ${by}` : null;
    case "changed":
      return by ? `Changed by ${by}` : "Changed";
    case "released":
      return by ? `Released by ${by}` : null;
    case "answered":
      return by ? `Answered by hand by ${by}` : null;
    case "dropped":
      return by ? `Dropped by ${by}` : null;
    case "resent":
      return by ? `Sent again by ${by}` : "Sent again";
  }
}

/** Everything people did with a call, oldest first. A changed call says so also when no act does; one answered by hand counts as changed too, and its act says it. */
export function actLines(call: Pick<TestCall, "acts" | "edited">): string[] {
  const lines = call.acts.map(actText).filter((t): t is string => t !== null);
  if (call.edited && !call.acts.some((a) => a.do === "changed" || a.do === "answered")) lines.push("Changed");
  return lines;
}

/** The last thing a named person did with a call, for its row of the run log; null when nobody is named. */
export function lastActText(call: Pick<TestCall, "acts">): string | null {
  for (let i = call.acts.length - 1; i >= 0; i--) if (call.acts[i]!.by) return actText(call.acts[i]!);
  return null;
}

/** The calls that were paused and have not ended, by ID, with the state they had when they were last looked at. */
export type FollowedCalls = ReadonlyMap<string, TestCall["state"]>;

/** What a screen reader is told of a new look at the run log: each call that was paused, goes on or ended after it was paused, once; "" when there is none. */
export function callNews(followed: FollowedCalls, calls: readonly TestCall[]): { said: string; followed: FollowedCalls } {
  const next = new Map<string, TestCall["state"]>();
  const said: string[] = [];
  for (const c of calls) {
    const was = followed.get(c.id);
    const paused = isPaused(c);
    if (!paused && was === undefined) continue;
    if (paused || c.state === "forwarded") next.set(c.id, c.state);
    if (was === c.state) continue;
    if (paused) said.push(`Call #${c.seq} is ${CALL_STATE_LABEL[c.state]}: ${c.method} ${c.path.split("?")[0]}.`);
    else said.push(c.state === "forwarded" ? `Call #${c.seq} goes on.` : `Call #${c.seq}: ${CALL_STATE_LABEL[c.state]}${c.status === null ? "" : `, ${c.status}`}.`);
  }
  const held = calls.filter(isPaused).length;
  return { said: said.length > 3 ? `${said.length} calls changed. Paused now: ${held}.` : said.join(" "), followed: next };
}

/** The title of the Test button for a person who may open the mode. */
export function testButtonTitle(mode: { available: boolean; canPause: boolean; readOnly: boolean }): string {
  if (!mode.available) return "System testing works on the main model, without a comparison";
  if (mode.canPause) return "System testing: watch real calls between services and pause them at a breakpoint";
  const why = mode.readOnly ? "Pausing calls is off on a read-only server." : `Your role cannot pause calls. That needs the permission ${permissionWords("testing")}.`;
  return `System testing: show a trace on the diagram. ${why}`;
}

/** Said once in a browser, when its first intercept point opened. */
export const FIRST_POINT_NOTICE =
  "An intercept point is open: dp now listens on a port of this computer and forwards the calls it gets there to the target's address.\n" +
  "Only targets on this computer are allowed, unless dp was started with --allow-target-host.";

export const LOG_FILE_TEXT = "One line for each call in .dp/testing-log.jsonl: time, method, path without the query, status, relationship and duration. Never a body or a header.";

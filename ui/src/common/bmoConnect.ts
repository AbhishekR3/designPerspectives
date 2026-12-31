/**
 * Wave 25a: has a route to an LLM been chosen on this machine? The Connect an LLM card and the home line show until one is.
 * A route counts as chosen when BMO is set to a direct route (or a command) that is ready, or the person picked "my own
 * agent or chat app" here. "Not now" hides the home line only; the card still shows when a task needs an LLM.
 *
 * The own agent chosen here goes before the project's route, until this browser forgets it: by saving a ready route in the BMO
 * settings (`routeSaved`), "Ask again" there, or "Use it instead" where BMO is asked (`ConnectedLlm`). An LLM that another
 * person connects forgets nothing. A component reads the choice each time it is drawn, so whoever changes it draws again.
 */

import { BMO_CONNECT_KEY, storage } from "../preferences";
import type { BmoStatus } from "../types";

export type ConnectChoice = "later" | "handoff" | null;

export const connectChoice = (): ConnectChoice => {
  const v = storage.get(BMO_CONNECT_KEY);
  return v === "later" || v === "handoff" ? v : null;
};
export const setConnectChoice = (v: "later" | "handoff" | null): void => {
  if (v === null)
    try {
      window.localStorage.removeItem(BMO_CONNECT_KEY);
    } catch {
      /* storage unavailable */
    }
  else storage.set(BMO_CONNECT_KEY, v);
};

/** The settings name a route on which dp reaches an LLM (it calls the provider, or runs the command), and it is ready. */
export const llmConnected = (status: Pick<BmoStatus, "route" | "routeReady">): boolean => (status.route === "direct" || status.route === "command") && status.routeReady.ok;

export const routeChosen = (status: Pick<BmoStatus, "route" | "routeReady">): boolean => llmConnected(status) || connectChoice() === "handoff";

/** This person may ask the connected LLM. `makesImport`: for a task that makes an import file, which the command does not run. */
export const mayUseConnected = (status: Pick<BmoStatus, "route" | "routeReady" | "canRun">, makesImport = false): boolean =>
  llmConnected(status) && status.canRun.ok && !(makesImport && status.route === "command");

let switchedHere = false;
/** "Use it instead" was pressed since the page was loaded: where BMO is asked, the way back to the own agent stays. */
export const hasSwitched = (): boolean => switchedHere;
/** From the own agent to the connected LLM, or back. */
export function switchTo(way: "llm" | "own"): void {
  switchedHere = way === "llm";
  setConnectChoice(way === "llm" ? null : "handoff");
}

const listeners = new Set<() => void>();
/** The BMO settings were changed from a place that is not the settings page: whatever shows BMO's status asks for it again. */
export const bmoStatusChanged = (): void => listeners.forEach((l) => l());
/** Calls `again` at each such change, until what it returns is called. */
export function onBmoStatusChanged(again: () => void): () => void {
  listeners.add(again);
  return () => void listeners.delete(again);
}

/** The person saved the BMO settings in this browser. With a ready route they have just chosen that one, not their own agent. */
export function routeSaved(status: Pick<BmoStatus, "route" | "routeReady">): void {
  if (llmConnected(status) && connectChoice() === "handoff") setConnectChoice(null);
}

/** The sentence for the status line of the BMO settings. */
export function routeLine(status: Pick<BmoStatus, "route" | "routeReady" | "enabled" | "provider">): string {
  if (!status.enabled) return "Use an LLM is off: BMO answers with its commands only.";
  const ready = status.routeReady.ok ? "ready" : `not ready: ${status.routeReady.reason ?? "see the settings"}`;
  const direct = status.provider === "claude-code" ? "Claude Code on this computer, with your Claude plan" : "an API key or a local runtime, called by dP";
  const name = { direct, handoff: "your own agent or chat app", command: "a command dP runs", none: "none yet" }[status.route];
  return `Route: ${name}${status.route === "none" && !status.routeReady.reason ? "" : ` — ${ready}`}`;
}

/**
 * How a task reaches an LLM from here: "off" (LLM use is off), "connect" (no route chosen on this machine yet or the direct
 * route is not ready: the Connect an LLM card), "handoff" (own agent or chat app, chosen), "direct" (dp calls the provider; the
 * person may run), "blocked" (anything else, with the status's own reason).
 */
export type LlmMode = "off" | "connect" | "handoff" | "direct" | "blocked";
export function llmMode(status: BmoStatus): LlmMode {
  if (!status.enabled) return "off";
  // A plugged-in backend (tests only) answers every run, whatever the settings' route says.
  if (status.fake && status.canRun.ok) return "direct";
  // Own agent or chat app chosen here: the handoff steps, whatever the route (the server's handoff gate skips the direct check).
  if (connectChoice() === "handoff") return "handoff";
  if (status.route === "handoff") return connectChoice() === "handoff" ? "handoff" : "connect";
  // The command backend (Wave 25b) runs through /api/bmo/run as a direct run does.
  if (status.route === "direct" || status.route === "command") return !status.routeReady.ok ? "connect" : status.canRun.ok ? "direct" : "blocked";
  if (status.route === "none") return "connect";
  return "blocked";
}

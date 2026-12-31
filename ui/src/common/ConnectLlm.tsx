/**
 * The Connect an LLM card (Wave 25a): shown when a feature needs an LLM and none is reachable, and from the home line.
 * It lists the ways to reach one. Claude Code is connected right here (ConnectClaude.tsx). Choosing "my own agent or chat app" is remembered on this machine only (dp.bmoConnect).
 * The API key, the local runtime and the command (the person's own agent program, Wave 25b) are set up in the BMO settings.
 * `ConnectedLlm` is the line for a person who chose their own agent here while the project has an LLM.
 */

import { useEffect, useRef } from "react";
import { NEEDS_LLM, type BmoStatus } from "../types";
import { hasSwitched, llmMode, mayUseConnected, setConnectChoice, switchTo } from "./bmoConnect";
import { noRepeat } from "./bmoTurnsText";
import { ConnectClaude } from "./ConnectClaude";

interface Props {
  status: BmoStatus;
  /** Why BMO cannot run now (the status's own words); the NEEDS_LLM lead is cut off. */
  reason?: string;
  /** An LLM can be reached now: Claude Code was connected, or the person chose their own agent or chat app. The caller goes on. */
  onReady(): void;
  /** Not now: the caller closes the card. */
  onNotNow(): void;
}

export function ConnectLlm({ status, reason, onReady, onNotNow }: Props) {
  const root = useRef<HTMLDivElement>(null);
  // The first button or link of the card takes the focus.
  useEffect(() => root.current?.querySelector<HTMLElement>("a[href], button")?.focus(), []);
  const why = reason ? (reason.startsWith(NEEDS_LLM) ? reason.slice(NEEDS_LLM.length).trim() : reason) : "";
  const admin = status.canAdmin;
  return (
    <div className="bmo-connect" data-testid="bmo-connect" ref={root}>
      <h3>{NEEDS_LLM.replace(/\.$/, "")}</h3>
      {why && (
        <p className="small" data-testid="bmo-explainer-reason">
          {why}
        </p>
      )}
      <p className="muted small">Nothing is sent until you connect one and confirm a preview. Choose a way to reach an LLM:</p>
      <ul className="bmo-connect-routes">
        <li data-testid="bmo-connect-claude">
          <ConnectClaude admin={admin} onReady={onReady} />
        </li>
        <li data-testid="bmo-connect-key">
          <strong>An API key</strong> — the Claude API or the OpenAI API; dp calls the provider with a key kept sealed on this computer.{" "}
          {admin ? (
            <a href="#/settings/credentials" data-testid="bmo-settings-link">
              Connect one
            </a>
          ) : (
            <span className="muted small">Someone who may change BMO&apos;s settings can connect one there.</span>
          )}
        </li>
        <li data-testid="bmo-connect-local">
          <strong>A local runtime</strong> — Ollama, or another server that speaks the OpenAI API; on this machine, nothing leaves it.{" "}
          {admin && <a href="#/settings/credentials">Set it up in the BMO settings</a>}
        </li>
        <li data-testid="bmo-connect-handoff">
          <strong>Your own agent or chat app</strong> — dp writes the prompt to a file; your agent or chat app answers; dp checks the answer. dp sends nothing.
          <div>
            <button
              className={admin ? undefined : "primary"}
              onClick={() => {
                setConnectChoice("handoff");
                onReady();
              }}
              data-testid="bmo-connect-use-handoff"
            >
              Use my own agent or chat app
            </button>
          </div>
        </li>
        <li data-testid="bmo-connect-command">
          <strong>A command dp runs for you</strong> — your own agent program on the machine dp runs on; dp gives it the prompt on its standard input (no shell) and checks its answer.{" "}
          {admin ? (
            <a href="#/settings/credentials" data-testid="bmo-command-settings-link">
              Set it up in the BMO settings
            </a>
          ) : (
            <span className="muted small">Someone who may change BMO&apos;s settings can set one up there.</span>
          )}
        </li>
      </ul>
      <div className="row">
        <button
          onClick={() => {
            setConnectChoice("later");
            onNotNow();
          }}
          data-testid="bmo-connect-not-now"
        >
          Not now
        </button>
      </div>
    </div>
  );
}

/**
 * BMO uses the person's own agent or chat app, chosen in this browser, while the project has an LLM they may ask: one line that says
 * so, with the way to it and, once taken, the way back (the BMO settings have it too). It sends nothing: the caller draws again and
 * shows its preview.
 */
export function ConnectedLlm({ status, makesImport, className = "", onChange }: { status: BmoStatus; makesImport?: boolean; className?: string; onChange(): void }) {
  const mode = llmMode(status);
  const own = mode === "handoff";
  if (!mayUseConnected(status, makesImport) || !(own || (hasSwitched() && mode === "direct"))) return null;
  return (
    <p className={`small row wrap ${className}`} data-testid="bmo-connected">
      <span role="status">{own ? "You use your own agent or chat app. An LLM is connected for this project." : "BMO uses the connected LLM now."}</span>
      {/* One button for both ways: the keyboard stays on it. */}
      <button
        type="button"
        className="small"
        onClick={() => {
          switchTo(own ? "llm" : "own");
          onChange();
        }}
        onKeyDown={noRepeat}
        data-testid="bmo-connected-switch"
      >
        {own ? "Use it instead" : "Use my own agent or chat app"}
      </button>
    </p>
  );
}
